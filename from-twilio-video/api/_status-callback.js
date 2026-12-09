// purpleUMe webhooks in the shape of Twilio's room status callbacks, so that
// the handler you wrote for Twilio can stay while you move. Twilio sent a
// form-encoded POST with StatusCallbackEvent and friends; purpleUMe sends a
// signed JSON event. Vercel does not turn files whose name starts with "_"
// into functions.

const NAMES = {
  'room.started': 'room-created',
  'room.finished': 'room-ended',
  'participant.joined': 'participant-connected',
  'participant.left': 'participant-disconnected',
  'track.published': 'track-added',
  'track.unpublished': 'track-removed',
};

/**
 * The parameters your Twilio status callback handler read, made from a
 * verified purpleUMe event. Null for events that Twilio had no callback for
 * (moderation, usage, webhook.test): handle those by their own `type`.
 *
 * Sids are purpleUMe's (`rm_...`, `pa_...`, `tr_...`), not Twilio's (`RM...`).
 */
export function toStatusCallback(event) {
  const name = NAMES[event?.type];
  if (!name) return null;
  const d = event.data ?? {};
  const params = {
    StatusCallbackEvent: name,
    RoomName: d.room?.name,
    RoomSid: d.room?.sid,
    Timestamp: new Date(event.created * 1000).toISOString(),
    // Not a Twilio field: purpleUMe's event id, the same on every retry. De-duplicate on it.
    EventId: event.id,
  };
  if (name === 'room-created') params.RoomStatus = 'in-progress';
  if (name === 'room-ended') {
    params.RoomStatus = 'completed';
    params.RoomDuration = d.usage?.durationSeconds;
    // Not in Twilio's callback: the usage of this room session.
    params.ParticipantMinutes = d.usage?.participantMinutes;
  }
  if (d.participant) {
    params.ParticipantIdentity = d.participant.identity;
    params.ParticipantSid = d.participant.sid;
  }
  if (name === 'participant-connected') params.ParticipantStatus = 'connected';
  if (name === 'participant-disconnected') {
    params.ParticipantStatus = 'disconnected';
    params.ParticipantDuration = d.durationSeconds;
    // Not in Twilio's callback: why they left (left, kicked, banned, timeout, ...).
    params.ParticipantLeftReason = d.reason;
  }
  if (d.track) {
    params.TrackSid = d.track.sid;
    params.TrackKind = d.track.kind; // audio or video (Twilio also had data)
    params.TrackName = d.track.source; // camera, microphone or screen
  }
  // Drop the fields an event did not carry, as a form post would not have them.
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));
}
