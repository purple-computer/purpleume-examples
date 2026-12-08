package main

import (
	"net/url"
	"strings"
	"testing"
)

func TestAuthorizedWantsExactlyBearerAndThePasscode(t *testing.T) {
	for header, want := range map[string]bool{
		"Bearer correct-horse-battery": true,
		"Bearer correct-horse-batter":  false,
		"correct-horse-battery":        false,
		"Basic correct-horse-battery":  false,
		"Bearer ":                      false,
		"":                             false,
	} {
		if got := authorized(header, "correct-horse-battery"); got != want {
			t.Errorf("%q: %v", header, got)
		}
	}
}

func TestSettingsPatchKeepsKnownFields(t *testing.T) {
	p, msg := settingsPatch([]byte(`{"enabled":true,"mode":"auto","failMode":"closed","actions":{"violence":"blur"},"thresholds":{"dangerous":0.9},"sources":["camera"],"allowExternalProcessing":false}`))
	if msg != "" {
		t.Fatal(msg)
	}
	if !*p.Enabled || *p.Mode != "auto" || *p.FailMode != "closed" || p.Actions["violence"] != "blur" || p.Thresholds["dangerous"] != 0.9 || len(*p.Sources) != 1 || *p.AllowExternalProcessing {
		t.Errorf("%+v", p)
	}
}

func TestSettingsPatchRefusesEverythingElse(t *testing.T) {
	for _, body := range []string{
		`null`, `[]`, `"x"`, `{}`, `{`,
		`{"allowDistillation":true}`,
		`{"enabled":"yes"}`, `{"enabled":null}`,
		`{"mode":"sometimes"}`, `{"failMode":"half"}`,
		`{"actions":{}}`, `{"actions":{"hate":"block"}}`, `{"actions":{"sexual":"ban"}}`,
		`{"thresholds":{"sexual":0.49}}`, `{"thresholds":{"sexual":1}}`, `{"thresholds":{"sexual":"0.9"}}`,
		`{"sources":["microphone"]}`, `{"sources":["camera","camera"]}`, `{"sources":null}`,
	} {
		if _, msg := settingsPatch([]byte(body)); msg == "" {
			t.Errorf("%s was accepted", body)
		}
	}
}

func TestIncidentQueryChecksTheFilters(t *testing.T) {
	q, _ := url.ParseQuery("room=a.b:c-d_e&since=2026-12-01T00:00:00Z&limit=200&region=global")
	p, msg := incidentQuery(q)
	if msg != "" || p.Room != "a.b:c-d_e" || p.Limit != 200 || p.Region != "global" || p.Since.IsZero() {
		t.Errorf("%+v %s", p, msg)
	}
	if p, _ := incidentQuery(url.Values{}); p.Limit != 50 {
		t.Errorf("default limit %d", p.Limit)
	}
	for _, bad := range []string{"room=a%20b", "since=yesterday", "limit=0", "limit=201", "limit=1.5", "cursor=" + strings.Repeat("x", 513), "region=NOT"} {
		q, _ := url.ParseQuery(bad)
		if _, msg := incidentQuery(q); msg == "" {
			t.Errorf("%s was accepted", bad)
		}
	}
}
