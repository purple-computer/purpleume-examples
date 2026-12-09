package main

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// thumbs keeps the latest JPEG of each room in a directory, one file per
// room, and what the room list page shows next to it.
type thumbs struct {
	dir string

	mu    sync.Mutex
	rooms map[string]*roomInfo
}

type roomInfo struct {
	Room         string    `json:"room"`
	Participants int       `json:"participants"` // without the watcher
	Thumbnail    string    `json:"thumbnail,omitempty"`
	Updated      time.Time `json:"updated,omitzero"`
	Showing      string    `json:"showing,omitempty"` // whose video it is
}

func newThumbs(dir string) (*thumbs, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	// Pictures of an earlier run show rooms as they were then: start empty.
	old, _ := filepath.Glob(filepath.Join(dir, "*.jpg"))
	for _, f := range old {
		_ = os.Remove(f)
	}
	return &thumbs{dir: dir, rooms: map[string]*roomInfo{}}, nil
}

var unsafeChars = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

// fileFor is the file name of a room's thumbnail.
func fileFor(room string) string {
	s := unsafeChars.ReplaceAllString(room, "_")
	if len(s) > 100 {
		s = s[:100]
	}
	return s + ".jpg"
}

// put replaces the room's thumbnail: written to a temporary file and renamed,
// so a reader never gets half a picture.
func (t *thumbs) put(room, identity string, jpeg []byte, at time.Time) error {
	path := filepath.Join(t.dir, fileFor(room))
	tmp, err := os.CreateTemp(t.dir, ".thumb-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(jpeg); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		return err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	info := t.info(room)
	info.Thumbnail, info.Updated, info.Showing = fileFor(room), at.UTC(), identity
	return nil
}

// remove deletes the room's thumbnail: the room ended, nobody shows video,
// or moderation flagged the picture.
func (t *thumbs) remove(room string) {
	_ = os.Remove(filepath.Join(t.dir, fileFor(room)))
	t.mu.Lock()
	defer t.mu.Unlock()
	if info := t.rooms[room]; info != nil {
		info.Thumbnail, info.Updated, info.Showing = "", time.Time{}, ""
	}
}

func (t *thumbs) info(room string) *roomInfo {
	info := t.rooms[room]
	if info == nil {
		info = &roomInfo{Room: room}
		t.rooms[room] = info
	}
	return info
}

// setCounts takes the open rooms from the REST API: their participant
// counts, without the watcher. Rooms that are no longer open are dropped.
func (t *thumbs) setCounts(rooms []purpleume.Room, watching map[string]bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	open := map[string]bool{}
	for _, r := range rooms {
		if info := t.rooms[r.Name]; info != nil || watching[r.Name] {
			info = t.info(r.Name)
			n := r.ParticipantCount
			if watching[r.Name] {
				n--
			}
			info.Participants = max(n, 0)
			open[r.Name] = true
		}
	}
	for name, info := range t.rooms {
		if !open[name] && info.Thumbnail == "" {
			delete(t.rooms, name)
		}
	}
}

// list is the rooms for the page, the busiest first.
func (t *thumbs) list() []roomInfo {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]roomInfo, 0, len(t.rooms))
	for _, info := range t.rooms {
		out = append(out, *info)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Participants != out[j].Participants {
			return out[i].Participants > out[j].Participants
		}
		return out[i].Room < out[j].Room
	})
	return out
}
