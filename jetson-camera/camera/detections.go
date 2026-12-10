package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net"
	"sync"
	"time"
	"unicode/utf8"
)

// A detection as your vision program sends it, one JSON datagram per frame:
//
//	{"objects":[{"label":"person","score":0.91,"box":[0.12,0.30,0.20,0.55]}]}
//
// box is x, y, width, height as fractions of the picture (0 to 1), so that
// the page draws it at any size.
type object struct {
	Label string     `json:"label"`
	Score float64    `json:"score"`
	Box   [4]float64 `json:"box"`
}

type detections struct {
	Objects []object `json:"objects"`
}

const maxObjects = 50

// cleanDetections checks a datagram and writes it again with only the known
// fields, so that the page gets what it expects and the payload stays under
// the 4096 bytes of a message.
func cleanDetections(b []byte) (string, error) {
	var d detections
	if err := json.Unmarshal(b, &d); err != nil {
		return "", fmt.Errorf("not JSON: %w", err)
	}
	if d.Objects == nil {
		return "", errors.New(`no "objects" list`)
	}
	if len(d.Objects) > maxObjects {
		d.Objects = d.Objects[:maxObjects]
	}
	for i, o := range d.Objects {
		if o.Label == "" || utf8.RuneCountInString(o.Label) > 40 {
			return "", fmt.Errorf("object %d: a label of 1 to 40 characters", i)
		}
		if !(o.Score >= 0 && o.Score <= 1) {
			return "", fmt.Errorf("object %d: score must be 0 to 1", i)
		}
		for _, v := range o.Box {
			if !(v >= 0 && v <= 1) {
				return "", fmt.Errorf("object %d: box values must be 0 to 1", i)
			}
		}
		d.Objects[i].Score = math.Round(o.Score*100) / 100
		for j, v := range o.Box {
			d.Objects[i].Box[j] = math.Round(v*1000) / 1000
		}
	}
	out, err := json.Marshal(d)
	if err != nil {
		return "", err
	}
	if len(out) > 4096 {
		return "", errors.New("more than 4096 bytes")
	}
	return string(out), nil
}

// latest keeps only the newest detections: the camera moves on, so an old
// result is worth nothing once a newer one exists.
type latest struct {
	mu      sync.Mutex
	payload string
	version int
}

func (l *latest) set(p string) {
	l.mu.Lock()
	l.payload, l.version = p, l.version+1
	l.mu.Unlock()
}

// since returns the payload when it is newer than version.
func (l *latest) since(version int) (string, int, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.payload, l.version, l.version > version
}

// listenDetections reads datagrams from the vision program until ctx ends.
func listenDetections(ctx context.Context, conn net.PacketConn, into *latest) {
	go func() {
		<-ctx.Done()
		_ = conn.Close()
	}()
	buf := make([]byte, 65536)
	for {
		n, _, err := conn.ReadFrom(buf)
		if err != nil {
			return
		}
		p, err := cleanDetections(buf[:n])
		if err != nil {
			log.Printf("detections: dropped a datagram: %v", err)
			continue
		}
		into.set(p)
	}
}

// sender is what forwardDetections sends with: room.SendMessage.
type sender func(ctx context.Context, payload string) error

// forwardDetections sends the newest detections at most once per tick (the
// room allows 20 messages a second per participant; 5 is plenty for boxes).
func forwardDetections(ctx context.Context, from *latest, send sender, tick <-chan time.Time) {
	version := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick:
		}
		p, v, fresh := from.since(version)
		if !fresh {
			continue
		}
		version = v
		if err := send(ctx, p); err != nil && ctx.Err() == nil {
			log.Printf("detections: %v", err)
		}
	}
}
