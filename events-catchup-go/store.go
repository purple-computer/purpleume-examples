package main

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// store remembers where the catch-up is: the created time of the newest event
// it has read, and the ids handled since a little before that, by the
// catch-up or by a webhook. It is saved to a JSON file; in your service, keep
// it in the database your handlers write to, in the same transaction (see the
// README).
type store struct {
	mu   sync.Mutex
	path string
	st   state
}

type state struct {
	// CaughtUp is the created time (Unix seconds) of the newest event the
	// catch-up has read. Events that only came by webhook do not move it: an
	// event missed before them must still be read.
	CaughtUp int64 `json:"caughtUp"`
	// Seen holds the ids of the events handled, with their created time, back
	// to CaughtUp minus the look-back. Older ids are forgotten: the next
	// catch-up does not ask for events that old.
	Seen map[string]int64 `json:"seen"`
}

func openStore(path string) (*store, error) {
	s := &store{path: path, st: state{Seen: map[string]int64{}}}
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(b, &s.st); err != nil {
		return nil, err
	}
	if s.st.Seen == nil {
		s.st.Seen = map[string]int64{}
	}
	return s, nil
}

// caughtUp returns the created time of the newest event the catch-up has
// read, zero if none.
func (s *store) caughtUp() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.st.CaughtUp
}

// advance moves CaughtUp to created when that is newer.
func (s *store) advance(created int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if created > s.st.CaughtUp {
		s.st.CaughtUp = created
	}
}

// handleOnce calls handle for an event whose id it has not seen, and then
// remembers the id. It reports whether handle ran. When handle fails, the id
// is not remembered, so the next catch-up or a webhook retry tries again.
func (s *store) handleOnce(ctx context.Context, ev *purpleume.Event, handle func(context.Context, *purpleume.Event) error) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.st.Seen[ev.ID]; ok {
		return false, nil
	}
	if err := handle(ctx, ev); err != nil {
		return false, err
	}
	s.st.Seen[ev.ID] = ev.Created
	return true, nil
}

// forget drops the ids of events created before the given time.
func (s *store) forget(before int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, created := range s.st.Seen {
		if created < before {
			delete(s.st.Seen, id)
		}
	}
}

// seenCount is the number of ids remembered.
func (s *store) seenCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.st.Seen)
}

// save writes the state to a temporary file and renames it over the old one,
// so that a crash in the middle leaves the old file whole.
func (s *store) save() error {
	s.mu.Lock()
	b, err := json.Marshal(s.st)
	s.mu.Unlock()
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.path), ".state-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), s.path)
}

// unixTime turns Unix seconds into a time, zero for zero.
func unixTime(sec int64) time.Time {
	if sec == 0 {
		return time.Time{}
	}
	return time.Unix(sec, 0).UTC()
}
