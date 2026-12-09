// purpleUMe webhooks in the shape of the Chime meeting events your backend
// received from Amazon EventBridge ("Chime Meeting State Change"), so the
// handler written for those can stay while you move. EventBridge delivered
// them to a rule's target; purpleUMe posts a signed JSON event to your URL.
// Vercel does not turn files whose name starts with "_" into functions.

/**
 * The `detail` your EventBridge handler read, made from a verified purpleUMe
 * event. Null for events that had no Chime counterpart (the microphone,
 * moderation, usage, webhook.test): handle those by their own `type`.
 *
 * The ids are purpleUMe's (`rm_...`, `pa_...`), not Chime's UUIDs. The room
 * name stands where `externalMeetingId` was, the identity where
 * `externalUserId` was.
 */
export function toChimeDetail(event) {
  const d = event?.data ?? {};
  const eventType = chimeType(event?.type, d);
  if (!eventType) return null;
  const detail = {
    eventType,
    timestamp: (event.created ?? 0) * 1000, // Chime used milliseconds
    meetingId: d.room?.sid,
    externalMeetingId: d.room?.name,
    // Not a Chime field: purpleUMe's event id, the same on every retry. De-duplicate on it.
    eventId: event.id,
  };
  if (d.participant) {
    detail.attendeeId = d.participant.sid;
    detail.externalUserId = d.participant.identity;
  }
  // Not in Chime's events: why someone left, and the room's usage at the end.
  if (event.type === 'participant.left') detail.reason = d.reason;
  if (event.type === 'room.finished') detail.durationSeconds = d.usage?.durationSeconds;
  return Object.fromEntries(Object.entries(detail).filter(([, v]) => v !== undefined));
}

function chimeType(type, d) {
  switch (type) {
    case 'room.started':
      return 'chime:MeetingStarted';
    case 'room.finished':
      return 'chime:MeetingEnded';
    case 'participant.joined':
      return 'chime:AttendeeJoined';
    case 'participant.left':
      // A connection that stopped answering, as Chime's AttendeeDropped.
      return d.reason === 'timeout' ? 'chime:AttendeeDropped' : 'chime:AttendeeLeft';
    case 'track.published':
    case 'track.unpublished': {
      const on = type === 'track.published';
      if (d.track?.source === 'camera') return on ? 'chime:AttendeeVideoStarted' : 'chime:AttendeeVideoStopped';
      if (d.track?.source === 'screen') return on ? 'chime:AttendeeContentJoined' : 'chime:AttendeeContentLeft';
      return null;
    }
    default:
      return null;
  }
}
