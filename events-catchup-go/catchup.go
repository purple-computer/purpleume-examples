package main

import (
	"context"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// Events are kept for 30 days; asking for older ones is pointless.
const retention = 30*24*time.Hour - time.Minute

// catchUp reads GET /v1/events and hands every event whose id the store has
// not seen to the handler, oldest first.
type catchUp struct {
	events *purpleume.EventsService
	store  *store
	// handle is handleEvent; the tests put their own in its place.
	handle func(ctx context.Context, ev *purpleume.Event, source string) error
	// lookback: how far before the newest event read to start reading
	// again. An event can be stored a little after its created time; the
	// look-back picks it up, and the store skips the ones already handled.
	lookback time.Duration
	// firstRun: how far back the very first catch-up reads, with no state yet.
	firstRun time.Duration
	now      func() time.Time

	mu   sync.Mutex
	last result
}

type result struct {
	At      time.Time `json:"at"`
	Since   time.Time `json:"since"`
	Pages   int       `json:"pages"`
	Listed  int       `json:"listed"`
	Handled int       `json:"handled"`
	Error   string    `json:"error,omitempty"`
}

// from is where the next catch-up starts: the look-back before the newest
// event it has read, or firstRun before now when it has read none yet.
func (c *catchUp) from() time.Time {
	now := c.now()
	since := now.Add(-c.firstRun)
	if caughtUp := c.store.caughtUp(); caughtUp != 0 {
		since = unixTime(caughtUp).Add(-c.lookback)
	}
	if oldest := now.Add(-retention); since.Before(oldest) {
		since = oldest
	}
	return since
}

// run reads every event created at or after since (from() when zero), page by
// page with the cursor of each page, and handles the new ones. Then it
// forgets the ids older than the next start and saves the state.
func (c *catchUp) run(ctx context.Context, since time.Time) (result, error) {
	if since.IsZero() {
		since = c.from()
	}
	r := result{At: c.now().UTC(), Since: since.UTC()}
	err := c.read(ctx, &r)
	if caughtUp := c.store.caughtUp(); caughtUp != 0 {
		c.store.forget(unixTime(caughtUp).Add(-c.lookback).Unix())
	}
	// Save what was handled even after an error: the next run continues from there.
	if saveErr := c.store.save(); err == nil {
		err = saveErr
	}
	if err != nil {
		r.Error = err.Error()
	}
	c.mu.Lock()
	c.last = r
	c.mu.Unlock()
	return r, err
}

func (c *catchUp) read(ctx context.Context, r *result) error {
	// purpleume:excerpt start
	cursor := ""
	for {
		// Oldest first. nextCursor is empty on the last page; within this
		// run, the cursor of each page leads to the next one.
		page, err := c.events.List(ctx, &purpleume.ListEventsParams{Since: r.Since, Cursor: cursor, Limit: 200})
		if err != nil {
			return err
		}
		r.Pages++
		for i := range page.Data {
			r.Listed++
			handled, err := c.store.handleOnce(ctx, &page.Data[i], func(ctx context.Context, ev *purpleume.Event) error {
				return c.handle(ctx, ev, "catch-up")
			})
			if err != nil {
				return err
			}
			if handled {
				r.Handled++
			}
			// Read and handled, now or before: the next run can start after it.
			c.store.advance(page.Data[i].Created)
		}
		if page.NextCursor == "" {
			return nil
		}
		cursor = page.NextCursor
	}
	// purpleume:excerpt end
}

// lastResult is the outcome of the latest run, for GET /status.
func (c *catchUp) lastResult() result {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.last
}
