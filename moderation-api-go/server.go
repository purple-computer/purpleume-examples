package main

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// errConfig is a missing setting. It is answered with a 500 that says what to do.
type errConfig string

func (e errConfig) Error() string { return string(e) }

// server holds what the handlers need. client is nil when
// PURPLEUME_API_SECRET is missing.
type server struct {
	client   *purpleume.Client
	passcode string
	log      *slog.Logger
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	// For the platform's health check. Answers without the passcode and
	// without calling purpleUMe.
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
	// Everything else is for staff with the passcode.
	mux.Handle("GET /moderation/settings", s.staff(s.getSettings))
	mux.Handle("PATCH /moderation/settings", s.staff(s.updateSettings))
	mux.Handle("GET /moderation/incidents", s.staff(s.listIncidents))
	mux.Handle("DELETE /rooms/{room}/participants/{identity}", s.staff(s.removeParticipant))
	return mux
}

// staff checks the configuration and the passcode, then runs h, and turns the
// error it returns into an answer.
func (s *server) staff(h func(http.ResponseWriter, *http.Request) error) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		err := func() error {
			if len(s.passcode) < 12 {
				return errConfig("Set ADMIN_PASSCODE to at least 12 characters (see .env.example).")
			}
			if !authorized(r.Header.Get("Authorization"), s.passcode) {
				w.Header().Set("WWW-Authenticate", "Bearer")
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
				return nil
			}
			if s.client == nil {
				return errConfig("Set PURPLEUME_API_SECRET (see .env.example).")
			}
			return h(w, r)
		}()
		if err != nil {
			s.answerError(w, err)
		}
	})
}

// purpleume:excerpt start
// getSettings answers with the project's moderation settings.
func (s *server) getSettings(w http.ResponseWriter, r *http.Request) error {
	settings, err := s.client.Moderation.GetSettings(r.Context())
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, settings)
	return nil
}

// updateSettings changes the fields that are sent and answers with the
// settings as they are now. They apply to rooms in progress too.
func (s *server) updateSettings(w http.ResponseWriter, r *http.Request) error {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16<<10))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Send a JSON object of at most 16 KiB."})
		return nil
	}
	patch, msg := settingsPatch(body)
	if msg != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": msg})
		return nil
	}
	settings, err := s.client.Moderation.UpdateSettings(r.Context(), patch)
	if err != nil {
		return err
	}
	s.audit(r, "update_settings", slog.Any("patch", json.RawMessage(body)))
	writeJSON(w, http.StatusOK, settings)
	return nil
}

// purpleume:excerpt end

// incidentPage is one page of incidents. nextCursor is null on the last page,
// as in the REST API.
type incidentPage struct {
	Data       []purpleume.ModerationIncident `json:"data"`
	NextCursor *string                        `json:"nextCursor"`
}

// listIncidents answers with one page of incidents, newest first. Pass
// nextCursor back as ?cursor= for the next page.
func (s *server) listIncidents(w http.ResponseWriter, r *http.Request) error {
	params, msg := incidentQuery(r.URL.Query())
	if msg != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": msg})
		return nil
	}
	page, err := s.client.Moderation.ListIncidents(r.Context(), params)
	if err != nil {
		return err
	}
	out := incidentPage{Data: page.Data}
	if out.Data == nil {
		out.Data = []purpleume.ModerationIncident{}
	}
	if page.NextCursor != "" {
		out.NextCursor = &page.NextCursor
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// removeParticipant takes a participant out of the room. With ?ban=true the
// identity also cannot join this room again until the tokens it holds expire.
func (s *server) removeParticipant(w http.ResponseWriter, r *http.Request) error {
	room, identity := r.PathValue("room"), r.PathValue("identity")
	if !purpleume.ValidRoom(room) || !purpleume.ValidIdentity(identity) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_found"})
		return nil
	}
	region := r.URL.Query().Get("region")
	if region != "" && !purpleume.ValidRegion(region) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "region: that is not a region."})
		return nil
	}
	ban := r.URL.Query().Get("ban") == "true" || r.URL.Query().Get("ban") == "1"
	err := s.client.Participants.Remove(r.Context(), room, identity, &purpleume.RemoveParticipantParams{Region: region, Ban: ban})
	if err != nil {
		return err
	}
	action := "remove"
	if ban {
		action = "ban"
	}
	s.audit(r, action, slog.String("room", room), slog.String("identity", identity), slog.String("region", region))
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// answerError turns a missing setting into a 500 that says what to do, and
// purpleUMe's refusals into the same status and code. Its 5xx becomes 502.
func (s *server) answerError(w http.ResponseWriter, err error) {
	var cfg errConfig
	var apiErr *purpleume.APIError
	switch {
	case errors.As(err, &cfg):
		s.log.Error(cfg.Error())
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": cfg.Error()})
	case errors.As(err, &apiErr):
		status := apiErr.Status
		if status >= 500 || status == 0 {
			status = http.StatusBadGateway
		}
		writeJSON(w, status, map[string]string{"error": apiErr.Code, "message": apiErr.Message, "requestId": apiErr.RequestID})
	default:
		// A network failure, or a value the SDK refused before sending.
		s.log.Error("request failed", "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "connection_error", "message": "purpleUMe could not be reached."})
	}
}

// audit writes what a caller changed to the log, as one JSON line. Keep this
// in a database in your service, with who did it and why (see the README).
func (s *server) audit(r *http.Request, action string, attrs ...any) {
	attrs = append([]any{slog.String("action", action), slog.String("ip", r.RemoteAddr)}, attrs...)
	s.log.Info("admin_action", attrs...)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
