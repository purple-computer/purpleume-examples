package main

import "time"

// idleClock decides when the camera leaves: after nobody has watched for
// idle. It starts counting when the camera joins, so a visitor who gave up
// before the camera arrived does not keep it online.
type idleClock struct {
	idle       time.Duration
	emptySince time.Time // zero while somebody watches
}

func newIdleClock(idle time.Duration, joined time.Time) *idleClock {
	return &idleClock{idle: idle, emptySince: joined}
}

// leave is told how many visitors are in the room now.
func (c *idleClock) leave(visitors int, now time.Time) bool {
	if visitors > 0 {
		c.emptySince = time.Time{}
		return false
	}
	if c.emptySince.IsZero() {
		c.emptySince = now
	}
	return now.Sub(c.emptySince) >= c.idle
}
