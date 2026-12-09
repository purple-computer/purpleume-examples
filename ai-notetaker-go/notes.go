package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

// aiConfig is a server with the OpenAI-style API: /audio/transcriptions and
// /chat/completions. Every speaker's audio and the transcript go there.
type aiConfig struct {
	baseURL, apiKey     string
	sttModel, chatModel string
	language, prompt    string
}

const defaultPrompt = "You take notes of meetings. From the transcript, write in the language of the meeting: " +
	"a summary of three to five sentences, then the decisions, then the action items with who does them, then the open questions. " +
	"Use short Markdown lists. Write only what the transcript says; name the speaker of each decision and action item."

func (c aiConfig) check() error {
	var missing []string
	for _, v := range []struct{ name, value string }{
		{"OPENAI_BASE_URL", c.baseURL}, {"OPENAI_STT_MODEL", c.sttModel}, {"OPENAI_CHAT_MODEL", c.chatModel},
	} {
		if v.value == "" {
			missing = append(missing, v.name)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("set %s (see .env.example)", strings.Join(missing, ", "))
	}
	if !strings.HasPrefix(c.baseURL, "https://") && !strings.HasPrefix(c.baseURL, "http://") {
		return errors.New("OPENAI_BASE_URL must start with https:// or http://")
	}
	return nil
}

type aiClient struct {
	cfg  aiConfig
	http *http.Client
}

func newAIClient(cfg aiConfig) *aiClient {
	cfg.baseURL = strings.TrimRight(cfg.baseURL, "/")
	return &aiClient{cfg: cfg, http: &http.Client{Timeout: 10 * time.Minute}}
}

func (c *aiClient) post(ctx context.Context, path, contentType string, body []byte) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.cfg.baseURL+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", contentType)
	if c.cfg.apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+c.cfg.apiKey)
	}
	res, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, 20<<20))
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s: %d %.200s", path, res.StatusCode, b)
	}
	return b, nil
}

// segment is a piece of speech with its place on the recording's timeline.
type segment struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
	Text  string  `json:"text"`
}

// transcribe sends one speaker's Ogg Opus file as it was recorded, and asks
// for segments with times. Every file starts at the start of the recording,
// so these times line up across speakers. A server that answers without
// segments gives one segment at the speaker's first word.
func (c *aiClient) transcribe(ctx context.Context, file string, firstAudio float64) ([]segment, error) {
	ogg, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	_ = form.WriteField("model", c.cfg.sttModel)
	_ = form.WriteField("response_format", "verbose_json")
	if c.cfg.language != "" {
		_ = form.WriteField("language", c.cfg.language)
	}
	part, err := form.CreatePart(map[string][]string{
		"Content-Disposition": {`form-data; name="file"; filename="` + filepath.Base(file) + `"`},
		"Content-Type":        {"audio/ogg"},
	})
	if err != nil {
		return nil, err
	}
	_, _ = part.Write(ogg)
	_ = form.Close()
	b, err := c.post(ctx, "/audio/transcriptions", form.FormDataContentType(), body.Bytes())
	if err != nil {
		return nil, err
	}
	var res struct {
		Text     string    `json:"text"`
		Segments []segment `json:"segments"`
	}
	if err := json.Unmarshal(b, &res); err != nil {
		return nil, fmt.Errorf("transcription: unexpected answer %.200s", b)
	}
	if len(res.Segments) == 0 && strings.TrimSpace(res.Text) != "" {
		res.Segments = []segment{{Start: firstAudio, End: firstAudio, Text: res.Text}}
	}
	out := res.Segments[:0]
	for _, s := range res.Segments {
		if s.Text = strings.TrimSpace(s.Text); s.Text != "" {
			out = append(out, s)
		}
	}
	return out, nil
}

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

func (c *aiClient) chat(ctx context.Context, system, user string) (string, error) {
	req, _ := json.Marshal(map[string]any{"model": c.cfg.chatModel, "messages": []chatMessage{{"system", system}, {"user", user}}})
	b, err := c.post(ctx, "/chat/completions", "application/json", req)
	if err != nil {
		return "", err
	}
	var res struct {
		Choices []struct {
			Message chatMessage `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(b, &res); err != nil || len(res.Choices) == 0 {
		return "", fmt.Errorf("chat: unexpected answer %.200s", b)
	}
	return strings.TrimSpace(res.Choices[0].Message.Content), nil
}

// line is one segment of the transcript with its speaker.
type line struct {
	At      float64
	Speaker string
	Text    string
}

// mergeTranscript puts the segments of every speaker in the order they
// were said: "[mm:ss] Name: text".
func mergeTranscript(lines []line) string {
	sort.SliceStable(lines, func(i, j int) bool { return lines[i].At < lines[j].At })
	var b strings.Builder
	for _, l := range lines {
		s := int(l.At)
		fmt.Fprintf(&b, "[%02d:%02d] %s: %s\n", s/60, s%60, l.Speaker, l.Text)
	}
	return b.String()
}

// purpleume:excerpt start
// writeNotes turns a finished recording into transcript.txt and notes.md:
// each speaker's file goes to speech-to-text, the lines are merged in the
// order they were said, a language model writes the notes, and the notes
// are sent into the room with the REST API, for whoever is still there.
func (rc *recorder) writeNotes(ctx context.Context, rec *recording) error {
	var lines []line
	for _, sp := range rec.Speakers {
		segs, err := rc.ai.transcribe(ctx, filepath.Join(rec.dir, sp.File), sp.FirstAudio)
		if err != nil {
			return fmt.Errorf("%s: %w", sp.File, err)
		}
		who := sp.Name
		if who == "" {
			who = sp.Identity
		}
		for _, s := range segs {
			lines = append(lines, line{At: s.Start, Speaker: who, Text: s.Text})
		}
	}
	transcript := mergeTranscript(lines)
	if err := os.WriteFile(filepath.Join(rec.dir, "transcript.txt"), []byte(transcript), 0o644); err != nil {
		return err
	}
	if transcript == "" {
		return errors.New("nothing was said")
	}
	notes, err := rc.ai.chat(ctx, rc.prompt, "Transcript of the meeting in the room "+rec.Room+":\n\n"+transcript)
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(rec.dir, "notes.md"), []byte(notes+"\n"), 0o644); err != nil {
		return err
	}
	rc.sendNotes(rec.Room, rec.ID, notes)
	return nil
}

// purpleume:excerpt end

// sendNotes sends the notes on the topic "notes", in parts that fit the
// 4,096-byte limit of a message: {"id", "part", "of", "text"}.
func (rc *recorder) sendNotes(room, id, notes string) {
	parts := splitUTF8(notes, 2500)
	for i, p := range parts {
		payload, _ := json.Marshal(map[string]any{"id": id, "part": i + 1, "of": len(parts), "text": p})
		if err := rc.send(room, "notes", string(payload)); err != nil {
			rc.logf("%s: could not send the notes: %v", id, err)
			return
		}
	}
}

// splitUTF8 cuts s into pieces of at most n bytes, preferably at a line
// break, never inside a character.
func splitUTF8(s string, n int) []string {
	var out []string
	for len(s) > n {
		cut := n
		for cut > 0 && !utf8.RuneStart(s[cut]) {
			cut--
		}
		if nl := strings.LastIndexByte(s[:cut], '\n'); nl > n/2 {
			cut = nl + 1
		}
		out = append(out, s[:cut])
		s = s[cut:]
	}
	if s != "" {
		out = append(out, s)
	}
	return out
}
