package main

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"
	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// A secret of the right shape; it belongs to no project.
const testSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

// report builds a stats report like pion's: a selected pair, two candidates,
// an audio and a video inbound stream.
func report(rtt float64, audioPkts, videoPkts uint32, lost int32, bytesIn, bytesOut uint64, relay bool) webrtc.StatsReport {
	remoteType := webrtc.ICECandidateTypeHost
	if relay {
		remoteType = webrtc.ICECandidateTypeRelay
	}
	return webrtc.StatsReport{
		"T1":    webrtc.TransportStats{ID: "T1", Type: webrtc.StatsTypeTransport, SelectedCandidatePairID: "CP2"},
		"CP1":   webrtc.ICECandidatePairStats{ID: "CP1", State: webrtc.StatsICECandidatePairStateFailed, CurrentRoundTripTime: 9},
		"CP2":   webrtc.ICECandidatePairStats{ID: "CP2", LocalCandidateID: "L", RemoteCandidateID: "R", State: webrtc.StatsICECandidatePairStateSucceeded, CurrentRoundTripTime: rtt},
		"L":     webrtc.ICECandidateStats{ID: "L", CandidateType: webrtc.ICECandidateTypeHost},
		"R":     webrtc.ICECandidateStats{ID: "R", CandidateType: remoteType},
		"IN-a":  webrtc.InboundRTPStreamStats{ID: "IN-a", Kind: "audio", PacketsReceived: audioPkts, BytesReceived: bytesIn / 4, Jitter: 0.004},
		"IN-v":  &webrtc.InboundRTPStreamStats{ID: "IN-v", Kind: "video", PacketsReceived: videoPkts, PacketsLost: lost, BytesReceived: bytesIn - bytesIn/4, Jitter: 0.012},
		"OUT-1": webrtc.OutboundRTPStreamStats{ID: "OUT-1", BytesSent: bytesOut},
	}
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

func TestSummarizeTakesTheSelectedPair(t *testing.T) {
	at := time.Unix(100, 0)
	got := summarize(report(0.042, 100, 300, 4, 80000, 1000, true), at)
	if !near(got.rtt, 0.042) || !got.relayed {
		t.Fatalf("rtt=%v relayed=%v, want the selected pair CP2 (42 ms, relayed)", got.rtt, got.relayed)
	}
	if got.packetsReceived != 400 || got.packetsLost != 4 || got.bytesReceived != 80000 || got.bytesSent != 1000 || got.inbound != 2 {
		t.Fatalf("totals = %+v", got)
	}
	if !near(got.jitter, 0.012) {
		t.Fatalf("jitter = %v, want the largest stream's", got.jitter)
	}
}

func TestSummarizeWithoutTransportUsesTheNominatedPair(t *testing.T) {
	r := webrtc.StatsReport{
		"a": webrtc.ICECandidatePairStats{ID: "a", State: webrtc.StatsICECandidatePairStateSucceeded, CurrentRoundTripTime: 0.5},
		"b": webrtc.ICECandidatePairStats{ID: "b", Nominated: true, CurrentRoundTripTime: 0.02},
	}
	if got := summarize(r, time.Now()); !near(got.rtt, 0.02) || got.relayed {
		t.Fatalf("rtt=%v relayed=%v", got.rtt, got.relayed)
	}
	if got := summarize(webrtc.StatsReport{}, time.Now()); got.rtt != 0 || got.inbound != 0 {
		t.Fatalf("empty report: %+v", got)
	}
}

func TestDiffIsPerInterval(t *testing.T) {
	t0, t1 := time.Unix(100, 0), time.Unix(105, 0)
	a := summarize(report(0.03, 100, 300, 2, 100000, 5000, false), t0)
	b := summarize(report(0.05, 200, 690, 12, 725000, 30000, false), t1)

	first := diff(nil, a)
	if !first.FirstAfter || !near(first.RTTMs, 30) {
		t.Fatalf("first sample = %+v", first)
	}
	s := diff(&a, b)
	if s.FirstAfter || !near(s.Interval, 5) || !near(s.RTTMs, 50) {
		t.Fatalf("sample = %+v", s)
	}
	// 625,000 bytes in 5 s = 1,000 kbit/s; 25,000 bytes sent = 40 kbit/s.
	if !near(s.RecvKbps, 1000) || !near(s.SendKbps, 40) {
		t.Fatalf("bitrates recv=%v send=%v", s.RecvKbps, s.SendKbps)
	}
	// 490 received and 10 lost in the interval: 2 %.
	if !near(s.Loss, 0.02) {
		t.Fatalf("loss = %v", s.Loss)
	}
}

func TestDiffAfterReconnectStartsAgain(t *testing.T) {
	a := summarize(report(0.03, 1000, 3000, 0, 9000000, 0, false), time.Unix(100, 0))
	b := summarize(report(0.03, 10, 30, 0, 9000, 0, false), time.Unix(105, 0))
	if s := diff(&a, b); !s.FirstAfter || s.RecvKbps != 0 {
		t.Fatalf("counters went backwards, sample = %+v", s)
	}
	// Late packets can make packetsLost go down; that is not negative loss.
	c := summarize(report(0.03, 1100, 3100, -3, 9100000, 0, false), time.Unix(105, 0))
	if s := diff(&a, c); s.Loss != 0 {
		t.Fatalf("loss = %v", s.Loss)
	}
}

func TestMetrics(t *testing.T) {
	p := &probe{room: "stage", rttWarnMs: 300, lossWarn: 0.05}
	rec := httptest.NewRecorder()
	routes(p).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if body := rec.Body.String(); strings.Contains(body, "{room=") || !strings.Contains(body, "# TYPE purpleume_call_rtt_seconds gauge") {
		t.Fatalf("before the first interval, only the comments:\n%s", body)
	}

	a := summarize(report(0.03, 100, 300, 2, 100000, 5000, true), time.Unix(100, 0))
	b := summarize(report(0.05, 200, 690, 12, 725000, 30000, true), time.Unix(105, 0))
	s := diff(&a, b)
	p.last, p.participants = &s, 3
	rec = httptest.NewRecorder()
	routes(p).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body := rec.Body.String()
	for _, want := range []string{
		`purpleume_call_rtt_seconds{room="stage"} 0.05`,
		`purpleume_call_packet_loss_ratio{room="stage"} 0.02`,
		`purpleume_call_receive_bits_per_second{room="stage"} 1e+06`,
		`purpleume_call_relayed{room="stage"} 1`,
		`purpleume_call_participants{room="stage"} 3`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %q in\n%s", want, body)
		}
	}

	rec = httptest.NewRecorder()
	routes(p).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/stats", nil))
	var st struct {
		Room string  `json:"room"`
		Last *sample `json:"last"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil || st.Room != "stage" || st.Last == nil || !near(st.Last.RecvKbps, 1000) {
		t.Fatalf("/stats = %s (%v)", rec.Body, err)
	}

	rec = httptest.NewRecorder()
	routes(p).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != 200 {
		t.Fatalf("/healthz = %d", rec.Code)
	}
}

// The probe's token lets it receive and nothing else.
func TestTokenOnlyReceives(t *testing.T) {
	token, err := mintToken(purpleume.NewTokenMinter(testSecret), config{room: "stage", identity: "stats-probe", resolution: "720p"})
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("not a JWT: %d parts", len(parts))
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var claims purpleume.Claims
	if err := json.Unmarshal(payload, &claims); err != nil {
		t.Fatal(err)
	}
	g := claims.Grants
	if claims.Room != "stage" || claims.Identity != "stats-probe" || claims.MaxResolution != "720p" || g == nil {
		t.Fatalf("claims = %+v", claims)
	}
	if g.Publish == nil || *g.Publish || g.Subscribe == nil || !*g.Subscribe || g.Message == nil || *g.Message || len(g.Sources) != 0 {
		t.Fatalf("grants = %+v", g)
	}
}

func TestCheck(t *testing.T) {
	ok := config{secret: testSecret, room: "stage", every: 5 * time.Second}
	if err := ok.check(); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]config{
		"no secret":  {room: "stage", every: time.Second},
		"bad secret": {secret: "nope", room: "stage", every: time.Second},
		"no room":    {secret: testSecret, every: time.Second},
		"too often":  {secret: testSecret, room: "stage", every: time.Millisecond},
	} {
		if c.check() == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
