// Your Zoom Video SDK signature endpoint signed a JWT (HS256, with the SDK
// secret) whose payload said which session to join (`tpc`), whether the user
// is its host (`role_type`), and a few options. Keep the code that decides
// that payload and translate its result here, so who may join which session
// and who is the host stay where they were. Vercel does not turn files whose
// name starts with "_" into functions.
import { createHash } from 'node:crypto';

// Room names: 1 to 128 characters of A-Z a-z 0-9 _ . : -
const ROOM_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
// Identities: 1 to 128 characters of A-Z a-z 0-9 _ . : @ -
const IDENTITY_RE = /^[A-Za-z0-9_.:@-]{1,128}$/;

// Payload fields about things Zoom ran for you. A purpleUMe token has no place
// for them: see the README for what replaces each one.
const SERVER_OPTIONS = ['cloud_recording_option', 'cloud_recording_election', 'geo_regions', 'session_key', 'telemetry_tracking_id'];

/**
 * The room for a session topic. A topic can be up to 200 characters of
 * anything; a room name cannot. Topics that already fit stay as they are, so
 * links and logs keep working; the others become `zoom-` and a hash of the
 * topic, the same for everyone who joins it.
 */
export function roomForTopic(tpc) {
  if (typeof tpc !== 'string' || tpc === '') throw new Error('tpc: the session topic is required');
  if (ROOM_RE.test(tpc)) return tpc;
  return `zoom-${createHash('sha256').update(tpc).digest('hex').slice(0, 32)}`;
}

/**
 * Translates the payload of a Zoom Video SDK JWT into what a purpleUMe token
 * needs.
 *
 *   tpc            the session topic: it becomes the room name
 *   role_type      1 for the host, 0 for everyone else
 *   user_identity  your id for the user: it becomes the identity
 *
 * Returns `{ room, identity, host, metadata, grants, dropped }`. `dropped`
 * names what has no place in a purpleUMe token, so that you can see in the
 * logs what to rebuild elsewhere.
 */
export function fromZoomSignature(payload) {
  const p = payload ?? {};
  const room = roomForTopic(p.tpc);
  if (typeof p.user_identity !== 'string' || !IDENTITY_RE.test(p.user_identity)) {
    throw new Error('user_identity: 1 to 128 characters of A-Z a-z 0-9 _ . : @ - (it becomes the identity)');
  }
  if (p.role_type !== 0 && p.role_type !== 1) throw new Error('role_type: 1 (host) or 0 (participant)');
  const dropped = [];
  if (room !== p.tpc) dropped.push(`tpc: renamed to ${room}`);
  for (const key of SERVER_OPTIONS) if (p[key] !== undefined) dropped.push(key);
  const host = p.role_type === 1;
  return {
    room,
    identity: p.user_identity,
    host,
    // Travels with the participant to everyone in the room: the page shows who
    // the host is. Rights come from the seat on your server, not from this.
    metadata: JSON.stringify({ role: host ? 'host' : 'participant' }),
    grants: {
      publish: true,
      subscribe: true,
      // Everyone could start video, audio and a screen share, unless the host
      // locked sharing. Leave 'screen' out here for people who must not share.
      sources: ['camera', 'microphone', 'screen'],
      // The chat client was open to everyone in the session.
      message: true,
    },
    dropped,
  };
}
