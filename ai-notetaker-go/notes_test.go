package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"
)

// fakeAI stands in for the OpenAI-style server: it answers each speaker's
// file with segments, and the chat with fixed notes, and keeps what it got.
type fakeAI struct {
	mu         sync.Mutex
	files      []string
	formats    []string
	transcript string
}

func (f *fakeAI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Header.Get("Authorization") != "Bearer test-key" {
		http.Error(w, "no key", http.StatusUnauthorized)
		return
	}
	switch r.URL.Path {
	case "/v1/audio/transcriptions":
		file, head, err := r.FormFile("file")
		if err != nil || r.FormValue("model") != "stt-model" {
			http.Error(w, "bad form", http.StatusBadRequest)
			return
		}
		b, _ := io.ReadAll(file)
		if !strings.HasPrefix(string(b), "OggS") {
			http.Error(w, "not ogg", http.StatusBadRequest)
			return
		}
		f.files = append(f.files, head.Filename)
		f.formats = append(f.formats, r.FormValue("response_format"))
		segs := map[string][]segment{
			"alice.ogg": {{Start: 1, End: 3, Text: " Let's ship on Friday. "}, {Start: 70, End: 72, Text: "Bob writes the release notes."}},
			"bob.ogg":   {{Start: 4.5, End: 6, Text: "Agreed."}},
		}[head.Filename]
		_ = json.NewEncoder(w).Encode(map[string]any{"text": "x", "segments": segs})
	case "/v1/chat/completions":
		var req struct {
			Model    string        `json:"model"`
			Messages []chatMessage `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		if req.Model != "chat-model" || len(req.Messages) != 2 || req.Messages[0].Role != "system" {
			http.Error(w, "bad chat", http.StatusBadRequest)
			return
		}
		f.transcript = req.Messages[1].Content
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": chatMessage{"assistant", "## Decisions\n- Ship on Friday (Alice)"}}}})
	default:
		http.NotFound(w, r)
	}
}

// After the meeting: every speaker's file is transcribed, the lines are
// merged in the order they were said, the notes are written and sent.
func TestWriteNotes(t *testing.T) {
	ai := &fakeAI{}
	srv := httptest.NewServer(ai)
	defer srv.Close()
	var sent []string
	rc := &recorder{ai: newAIClient(aiConfig{baseURL: srv.URL + "/v1/", apiKey: "test-key", sttModel: "stt-model", chatModel: "chat-model"}),
		prompt: defaultPrompt, logf: t.Logf,
		send: func(room, topic, payload string) error { sent = append(sent, room+" "+topic+" "+payload); return nil }}

	start := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	rec, _ := newRecording(t.TempDir(), "standup", start)
	alice, _ := rec.speakerFor("alice", "Alice")
	bob, _ := rec.speakerFor("bob", "")
	_ = alice.write(voice, start.Add(time.Second))
	_ = bob.write(voice, start.Add(4*time.Second))
	if err := rec.finish(start.Add(80 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if rec.Notes != notesWriting {
		t.Fatalf("notes = %q", rec.Notes)
	}
	err := rc.writeNotes(t.Context(), rec)
	if err := rec.setNotes(err); err != nil {
		t.Fatal(err)
	}
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(ai.files, ",") != "alice.ogg,bob.ogg" || strings.Join(ai.formats, ",") != "verbose_json,verbose_json" {
		t.Fatalf("files %v formats %v", ai.files, ai.formats)
	}
	want := "[00:01] Alice: Let's ship on Friday.\n[00:04] bob: Agreed.\n[01:10] Alice: Bob writes the release notes.\n"
	transcript, _ := os.ReadFile(filepath.Join(rec.dir, "transcript.txt"))
	if string(transcript) != want || !strings.HasSuffix(ai.transcript, want) {
		t.Fatalf("transcript = %q", transcript)
	}
	notes, _ := os.ReadFile(filepath.Join(rec.dir, "notes.md"))
	if !strings.Contains(string(notes), "Ship on Friday (Alice)") {
		t.Fatalf("notes = %q", notes)
	}
	if len(sent) != 1 || !strings.HasPrefix(sent[0], "standup notes ") || !strings.Contains(sent[0], `"part":1`) || !strings.Contains(sent[0], `"of":1`) {
		t.Fatalf("sent = %v", sent)
	}
	manifest, _ := os.ReadFile(filepath.Join(rec.dir, "manifest.json"))
	if !strings.Contains(string(manifest), `"notes": "done"`) {
		t.Fatalf("manifest = %s", manifest)
	}
}

// A failure of the AI server is kept in the manifest.
func TestWriteNotesFails(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "down", 503) }))
	defer srv.Close()
	rc := &recorder{ai: newAIClient(aiConfig{baseURL: srv.URL, sttModel: "s", chatModel: "c"}), logf: t.Logf,
		send: func(string, string, string) error { return errors.New("not called") }}
	start := time.Now()
	rec, _ := newRecording(t.TempDir(), "standup", start)
	sp, _ := rec.speakerFor("alice", "Alice")
	_ = sp.write(voice, start)
	_ = rec.finish(start.Add(time.Second))
	err := rc.writeNotes(t.Context(), rec)
	if err == nil || !strings.Contains(err.Error(), "503") {
		t.Fatalf("err = %v", err)
	}
	_ = rec.setNotes(err)
	manifest, _ := os.ReadFile(filepath.Join(rec.dir, "manifest.json"))
	if !strings.Contains(string(manifest), `"notes": "failed"`) {
		t.Fatalf("manifest = %s", manifest)
	}
}

// Long notes go out in parts that fit a message, never cut inside a character.
func TestSplitUTF8(t *testing.T) {
	s := strings.Repeat("議事録のメモ。\n", 400)
	parts := splitUTF8(s, 2500)
	if strings.Join(parts, "") != s || len(parts) < 2 {
		t.Fatalf("%d parts", len(parts))
	}
	for _, p := range parts {
		if len(p) > 2500 || !utf8.ValidString(p) {
			t.Fatalf("part of %d bytes, valid %t", len(p), utf8.ValidString(p))
		}
		payload, _ := json.Marshal(map[string]any{"id": "standup-20261209-100000", "part": 1, "of": 9, "text": p})
		if len(payload) > 4096 {
			t.Fatalf("payload of %d bytes", len(payload))
		}
	}
}

// The transcript and the notes are downloaded as text, never shown as HTML.
func TestDownloadNotes(t *testing.T) {
	dir := t.TempDir()
	rec, _ := newRecording(dir, "show", time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC))
	_ = rec.finish(rec.Started.Add(time.Second))
	_ = os.WriteFile(filepath.Join(rec.dir, "notes.md"), []byte("<script>x</script>"), 0o644)
	h := routes(config{passcode: "host-passcode-1", dir: dir}, &recorder{active: map[string]*recording{}}, nil)
	r := do(h, "GET", "/api/recordings/"+rec.ID+"/notes.md", "Bearer host-passcode-1", "")
	if r.Code != 200 || r.Header().Get("Content-Type") != "text/plain; charset=utf-8" || r.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("notes.md = %d %v", r.Code, r.Header())
	}
}
