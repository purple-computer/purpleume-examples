package main

import (
	"context"
	"log/slog"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// handleEvent is what your service does with each event, whether it came by
// webhook or by the catch-up. Here it writes a log line; put your own work in
// its place: attendance, session records, notices to staff.
//
// Return an error to have the event tried again: by the next catch-up, or by
// purpleUMe's retry when it came by webhook.
func handleEvent(_ context.Context, log *slog.Logger, ev *purpleume.Event, source string) error {
	attrs := []any{"id", ev.ID, "type", string(ev.Type), "created", ev.CreatedTime(), "source", source}
	switch ev.Type {
	case purpleume.EventParticipantJoined, purpleume.EventParticipantLeft:
		d, err := ev.ParticipantData()
		if err != nil {
			return err
		}
		attrs = append(attrs, "room", d.Room.Name, "identity", d.Participant.Identity)
		if ev.Type == purpleume.EventParticipantLeft {
			attrs = append(attrs, "reason", d.Reason)
		}
	case purpleume.EventRoomStarted, purpleume.EventRoomFinished:
		d, err := ev.RoomData()
		if err != nil {
			return err
		}
		attrs = append(attrs, "room", d.Room.Name)
		if d.Usage != nil {
			attrs = append(attrs, "participantMinutes", d.Usage.ParticipantMinutes)
		}
	case purpleume.EventModerationFlagged:
		d, err := ev.ModerationFlaggedData()
		if err != nil {
			return err
		}
		attrs = append(attrs, "room", d.Room.Name, "identity", d.Participant.Identity, "category", string(d.Category), "action", string(d.Action))
	default:
		// Types this service does not use, and types added after it was
		// written: accept them, so that nothing stops on them.
	}
	log.Info("event", attrs...)
	return nil
}
