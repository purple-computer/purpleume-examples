package main

// Checks of what a caller sends, without any I/O, so that they can be tested.
// The server passes on to purpleUMe only what these allow.

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

var (
	categories = []purpleume.ModerationCategory{"sexual", "violence", "dangerous"}
	actions    = []purpleume.ModerationAction{"notify", "blur", "block", "disconnect"}
)

// authorized reports whether the Authorization header is "Bearer <passcode>".
// It compares digests, so that the time taken says nothing about the passcode.
func authorized(header, passcode string) bool {
	given, ok := strings.CutPrefix(header, "Bearer ")
	if !ok || given == "" {
		return false
	}
	a, b := sha256.Sum256([]byte(given)), sha256.Sum256([]byte(passcode))
	return subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

// incidentQuery turns the query of GET /moderation/incidents into the
// parameters of Moderation.ListIncidents, or returns an error message.
func incidentQuery(q url.Values) (*purpleume.ListIncidentsParams, string) {
	p := &purpleume.ListIncidentsParams{Limit: 50}
	if room := q.Get("room"); room != "" {
		if !purpleume.ValidRoom(room) {
			return nil, "room: that is not a room name."
		}
		p.Room = room
	}
	if since := q.Get("since"); since != "" {
		t, err := time.Parse(time.RFC3339, since)
		if err != nil {
			return nil, "since: that is not a time (use RFC 3339, for example 2026-12-01T00:00:00Z)."
		}
		p.Since = t
	}
	if cursor := q.Get("cursor"); cursor != "" {
		if len(cursor) > 512 {
			return nil, "cursor: that is not a cursor."
		}
		p.Cursor = cursor
	}
	if limit := q.Get("limit"); limit != "" {
		n, err := strconv.Atoi(limit)
		if err != nil || n < 1 || n > 200 {
			return nil, "limit: a whole number from 1 to 200."
		}
		p.Limit = n
	}
	if region := q.Get("region"); region != "" {
		if !purpleume.ValidRegion(region) {
			return nil, "region: that is not a region."
		}
		p.Region = region
	}
	return p, ""
}

// settingsPatch turns the body of PATCH /moderation/settings into a
// ModerationSettingsPatch: only known fields with valid values, or an error
// message, so that nothing half-checked is sent.
//
// allowDistillation is left out on purpose: it is not offered on customer
// traffic yet (see the moderation docs).
func settingsPatch(body []byte) (purpleume.ModerationSettingsPatch, string) {
	var p purpleume.ModerationSettingsPatch
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(body, &fields); err != nil || fields == nil {
		return p, "Send a JSON object."
	}
	for key, raw := range fields {
		var msg string
		switch key {
		case "enabled":
			p.Enabled, msg = boolField(key, raw)
		case "allowTokenOverride":
			p.AllowTokenOverride, msg = boolField(key, raw)
		case "allowRemoteProcessing":
			p.AllowRemoteProcessing, msg = boolField(key, raw)
		case "allowExternalProcessing":
			p.AllowExternalProcessing, msg = boolField(key, raw)
		case "mode":
			var m purpleume.ModerationMode
			if strict(raw, &m) != nil || (m != "auto" && m != "fixed") {
				return p, "mode must be auto or fixed."
			}
			p.Mode = &m
		case "failMode":
			var f purpleume.FailMode
			if strict(raw, &f) != nil || (f != "open" && f != "closed") {
				return p, "failMode must be open or closed."
			}
			p.FailMode = &f
		case "actions":
			var m map[purpleume.ModerationCategory]purpleume.ModerationAction
			if strict(raw, &m) != nil || len(m) == 0 {
				return p, actionsMessage()
			}
			for c, a := range m {
				if !contains(categories, c) || !contains(actions, a) {
					return p, actionsMessage()
				}
			}
			p.Actions = m
		case "thresholds":
			var m map[purpleume.ModerationCategory]float64
			if strict(raw, &m) != nil || len(m) == 0 {
				return p, thresholdsMessage()
			}
			for c, v := range m {
				if !contains(categories, c) || v < 0.5 || v > 0.99 {
					return p, thresholdsMessage()
				}
			}
			p.Thresholds = m
		case "sources":
			var s []purpleume.TrackSource
			if strict(raw, &s) != nil || s == nil {
				return p, "sources: a list of camera and screen."
			}
			seen := map[purpleume.TrackSource]bool{}
			for _, v := range s {
				if (v != "camera" && v != "screen") || seen[v] {
					return p, "sources: a list of camera and screen."
				}
				seen[v] = true
			}
			p.Sources = &s
		default:
			return p, fmt.Sprintf("Unknown setting: %s.", key)
		}
		if msg != "" {
			return p, msg
		}
	}
	if len(fields) == 0 {
		return p, "Nothing to change."
	}
	return p, ""
}

func boolField(key string, raw json.RawMessage) (*bool, string) {
	var b bool
	if strict(raw, &b) != nil {
		return nil, key + " must be true or false."
	}
	return &b, ""
}

// strict decodes one value and refuses null, which json.Unmarshal would
// otherwise take as "leave it as it is".
func strict(raw json.RawMessage, v any) error {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return fmt.Errorf("null")
	}
	return json.Unmarshal(raw, v)
}

func contains[T comparable](list []T, v T) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func actionsMessage() string {
	return "actions: for each of sexual, violence, dangerous, one of notify, blur, block, disconnect."
}

func thresholdsMessage() string {
	return "thresholds: for each of sexual, violence, dangerous, a number from 0.5 to 0.99."
}
