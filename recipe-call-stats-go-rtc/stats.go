package main

import (
	"fmt"
	"io"
	"log"
	"sort"
	"sync"
	"time"

	"github.com/pion/webrtc/v4"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// totals are the counters of one stats report, added up over every track.
// They grow from the start of the connection.
type totals struct {
	at              time.Time
	rtt             float64 // seconds, from the selected candidate pair; 0 when unknown
	relayed         bool    // the selected pair goes through a TURN server
	packetsReceived uint64
	packetsLost     int64
	bytesReceived   uint64
	bytesSent       uint64
	jitter          float64 // seconds, the largest of the inbound streams
	inbound         int     // inbound RTP streams in the report
}

// sample is what one interval looked like: the difference between two totals.
type sample struct {
	At         time.Time `json:"at"`
	RTTMs      float64   `json:"rttMs"`
	Loss       float64   `json:"loss"` // 0 to 1, packets lost of packets expected in the interval
	RecvKbps   float64   `json:"recvKbps"`
	SendKbps   float64   `json:"sendKbps"`
	JitterMs   float64   `json:"jitterMs"`
	Relayed    bool      `json:"relayed"`
	Streams    int       `json:"streams"`
	Interval   float64   `json:"intervalSeconds"`
	FirstAfter bool      `json:"-"` // no previous totals: only RTT is meaningful
}

// summarize walks a report. Pion keeps the entries as values or pointers
// depending on the type; both are handled.
func summarize(report webrtc.StatsReport, at time.Time) totals {
	t := totals{at: at}
	var pairs []webrtc.ICECandidatePairStats
	candidates := map[string]webrtc.ICECandidateStats{}
	selected := ""
	for _, s := range report {
		switch v := s.(type) {
		case webrtc.ICECandidatePairStats:
			pairs = append(pairs, v)
		case *webrtc.ICECandidatePairStats:
			pairs = append(pairs, *v)
		case webrtc.ICECandidateStats:
			candidates[v.ID] = v
		case *webrtc.ICECandidateStats:
			candidates[v.ID] = *v
		case webrtc.TransportStats:
			selected = v.SelectedCandidatePairID
		case *webrtc.TransportStats:
			selected = v.SelectedCandidatePairID
		case webrtc.InboundRTPStreamStats:
			t.addInbound(v)
		case *webrtc.InboundRTPStreamStats:
			t.addInbound(*v)
		case webrtc.OutboundRTPStreamStats:
			t.bytesSent += v.BytesSent
		case *webrtc.OutboundRTPStreamStats:
			t.bytesSent += v.BytesSent
		}
	}
	if p, ok := selectedPair(pairs, selected); ok {
		t.rtt = p.CurrentRoundTripTime
		t.relayed = candidates[p.LocalCandidateID].CandidateType == webrtc.ICECandidateTypeRelay ||
			candidates[p.RemoteCandidateID].CandidateType == webrtc.ICECandidateTypeRelay
	}
	return t
}

func (t *totals) addInbound(s webrtc.InboundRTPStreamStats) {
	t.inbound++
	t.packetsReceived += uint64(s.PacketsReceived)
	t.packetsLost += int64(s.PacketsLost)
	t.bytesReceived += s.BytesReceived
	t.jitter = max(t.jitter, s.Jitter)
}

// selectedPair is the pair the transport names, else the nominated one, else
// one that succeeded. Pairs are sorted by id so the choice does not depend on
// the order of the map.
func selectedPair(pairs []webrtc.ICECandidatePairStats, id string) (webrtc.ICECandidatePairStats, bool) {
	sort.Slice(pairs, func(i, j int) bool { return pairs[i].ID < pairs[j].ID })
	for _, p := range pairs {
		if id != "" && p.ID == id {
			return p, true
		}
	}
	for _, p := range pairs {
		if p.Nominated {
			return p, true
		}
	}
	for _, p := range pairs {
		if p.State == webrtc.StatsICECandidatePairStateSucceeded {
			return p, true
		}
	}
	return webrtc.ICECandidatePairStats{}, false
}

// diff turns two totals into one interval. When a counter went backwards the
// connection is new (after a reconnect): the interval is skipped and only the
// round-trip time is reported.
func diff(prev *totals, cur totals) sample {
	s := sample{At: cur.at.UTC(), RTTMs: cur.rtt * 1000, JitterMs: cur.jitter * 1000, Relayed: cur.relayed, Streams: cur.inbound}
	if prev == nil || cur.bytesReceived < prev.bytesReceived || cur.bytesSent < prev.bytesSent ||
		cur.packetsReceived < prev.packetsReceived {
		s.FirstAfter = true
		return s
	}
	secs := cur.at.Sub(prev.at).Seconds()
	if secs <= 0 {
		s.FirstAfter = true
		return s
	}
	s.Interval = secs
	s.RecvKbps = float64(cur.bytesReceived-prev.bytesReceived) * 8 / secs / 1000
	s.SendKbps = float64(cur.bytesSent-prev.bytesSent) * 8 / secs / 1000
	received := float64(cur.packetsReceived - prev.packetsReceived)
	lost := float64(max(cur.packetsLost-prev.packetsLost, 0))
	if received+lost > 0 {
		s.Loss = lost / (received + lost)
	}
	return s
}

// probe keeps the latest sample of the room for /metrics and the log.
type probe struct {
	room         string
	rttWarnMs    float64
	lossWarn     float64
	mu           sync.Mutex
	prev         *totals
	last         *sample
	participants int
}

// purpleume:excerpt start
// watch reads room.Stats() every interval until the room ends. The report is
// pion's webrtc.StatsReport, the same entries a browser's getStats() has; the
// counters in it grow from the start of the connection, so each interval is
// the difference between two reports.
func (p *probe) watch(room *rtc.Room, every time.Duration) {
	tick := time.NewTicker(every)
	defer tick.Stop()
	for {
		select {
		case <-room.Done():
			return
		case now := <-tick.C:
			report := room.Stats() // nil while there is no connection
			if report == nil {
				continue
			}
			cur := summarize(report, now)
			p.mu.Lock()
			s := diff(p.prev, cur)
			p.prev, p.participants = &cur, len(room.Participants())
			if !s.FirstAfter {
				p.last = &s
			}
			p.mu.Unlock()
			if s.FirstAfter {
				continue
			}
			log.Printf("rtt=%.0fms loss=%.1f%% recv=%.0fkbps send=%.0fkbps jitter=%.0fms relayed=%t",
				s.RTTMs, s.Loss*100, s.RecvKbps, s.SendKbps, s.JitterMs, s.Relayed)
			if s.RTTMs > p.rttWarnMs || s.Loss > p.lossWarn {
				log.Printf("WARN %s: rtt %.0fms, loss %.1f%%", p.room, s.RTTMs, s.Loss*100)
			}
		}
	}
}

// purpleume:excerpt end

// reset forgets the previous totals: called on Reconnected, so that no
// interval spans two connections.
func (p *probe) reset() {
	p.mu.Lock()
	p.prev = nil
	p.mu.Unlock()
}

// forget clears everything when the program leaves the room.
func (p *probe) forget() {
	p.mu.Lock()
	p.prev, p.last, p.participants = nil, nil, 0
	p.mu.Unlock()
}

// latest returns the last interval, nil before there is one.
func (p *probe) latest() *sample {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.last == nil {
		return nil
	}
	s := *p.last
	return &s
}

// writeMetrics writes the latest interval in the Prometheus text format.
// Nothing but the comments is written before the first interval, so a scrape
// does not record zeros that were never measured.
func (p *probe) writeMetrics(w io.Writer) {
	p.mu.Lock()
	last, n := p.last, p.participants
	p.mu.Unlock()
	gauges := []struct {
		name, help string
		value      func(s *sample) float64
	}{
		{"purpleume_call_rtt_seconds", "Round-trip time of the selected ICE candidate pair.", func(s *sample) float64 { return s.RTTMs / 1000 }},
		{"purpleume_call_packet_loss_ratio", "Packets lost of packets expected in the last interval, 0 to 1.", func(s *sample) float64 { return s.Loss }},
		{"purpleume_call_receive_bits_per_second", "Bitrate received over all inbound streams in the last interval.", func(s *sample) float64 { return s.RecvKbps * 1000 }},
		{"purpleume_call_send_bits_per_second", "Bitrate sent in the last interval.", func(s *sample) float64 { return s.SendKbps * 1000 }},
		{"purpleume_call_jitter_seconds", "The largest jitter of the inbound streams.", func(s *sample) float64 { return s.JitterMs / 1000 }},
		{"purpleume_call_relayed", "1 when media goes through a TURN server.", func(s *sample) float64 { return boolFloat(s.Relayed) }},
		{"purpleume_call_participants", "Other participants in the room.", func(*sample) float64 { return float64(n) }},
	}
	for _, g := range gauges {
		fmt.Fprintf(w, "# HELP %s %s\n# TYPE %s gauge\n", g.name, g.help, g.name)
		if last != nil {
			fmt.Fprintf(w, "%s{room=%q} %g\n", g.name, p.room, g.value(last))
		}
	}
}

func boolFloat(b bool) float64 {
	if b {
		return 1
	}
	return 0
}
