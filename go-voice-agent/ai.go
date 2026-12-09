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
	"strings"
	"time"
)

// aiConfig is a server with the OpenAI-style API: /audio/transcriptions,
// /chat/completions and /audio/speech. Everything said to the agent goes there.
type aiConfig struct {
	baseURL, apiKey                         string
	sttModel, chatModel, ttsModel, ttsVoice string
	language, prompt                        string
}

const defaultPrompt = "You are a friendly voice assistant in a call. Answer in the language of the user, in one to three " +
	"short sentences. What you write is spoken: no lists, no markup, no emoji."

func (c aiConfig) check() error {
	var missing []string
	for _, v := range []struct{ name, value string }{
		{"OPENAI_BASE_URL", c.baseURL}, {"OPENAI_STT_MODEL", c.sttModel}, {"OPENAI_CHAT_MODEL", c.chatModel},
		{"OPENAI_TTS_MODEL", c.ttsModel}, {"OPENAI_TTS_VOICE", c.ttsVoice},
	} {
		if v.value == "" {
			missing = append(missing, v.name)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("AGENT_MODE=llm needs %s (see .env.example)", strings.Join(missing, ", "))
	}
	if !strings.HasPrefix(c.baseURL, "https://") && !strings.HasPrefix(c.baseURL, "http://") {
		return errors.New("OPENAI_BASE_URL must start with https:// or http://")
	}
	return nil
}

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type aiClient struct {
	cfg  aiConfig
	http *http.Client
}

func newAIClient(cfg aiConfig) *aiClient {
	cfg.baseURL = strings.TrimRight(cfg.baseURL, "/")
	return &aiClient{cfg: cfg, http: &http.Client{Timeout: 60 * time.Second}}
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

// transcribe sends what was heard as an Ogg Opus file: the packets as they
// came from the room, so nothing is decoded.
func (c *aiClient) transcribe(ctx context.Context, ogg []byte) (string, error) {
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	_ = form.WriteField("model", c.cfg.sttModel)
	if c.cfg.language != "" {
		_ = form.WriteField("language", c.cfg.language)
	}
	part, err := form.CreatePart(map[string][]string{
		"Content-Disposition": {`form-data; name="file"; filename="speech.ogg"`},
		"Content-Type":        {"audio/ogg"},
	})
	if err != nil {
		return "", err
	}
	_, _ = part.Write(ogg)
	_ = form.Close()
	b, err := c.post(ctx, "/audio/transcriptions", form.FormDataContentType(), body.Bytes())
	if err != nil {
		return "", err
	}
	var res struct {
		Text string `json:"text"`
	}
	err = json.Unmarshal(b, &res)
	return strings.TrimSpace(res.Text), err
}

func (c *aiClient) chat(ctx context.Context, history []chatMessage) (string, error) {
	prompt := c.cfg.prompt
	if prompt == "" {
		prompt = defaultPrompt
	}
	messages := append([]chatMessage{{Role: "system", Content: prompt}}, history...)
	req, _ := json.Marshal(map[string]any{"model": c.cfg.chatModel, "messages": messages})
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

// speak asks for Ogg Opus and returns its Opus packets, ready for the room.
func (c *aiClient) speak(ctx context.Context, text string) ([][]byte, error) {
	req, _ := json.Marshal(map[string]string{
		"model": c.cfg.ttsModel, "voice": c.cfg.ttsVoice, "input": text, "response_format": "opus",
	})
	b, err := c.post(ctx, "/audio/speech", "application/json", req)
	if err != nil {
		return nil, err
	}
	return oggPackets(b)
}
