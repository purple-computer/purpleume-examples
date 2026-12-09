// POST /api/mute {"room", "identity", "moderatorProof", "target", "muted"}:
// the moderator mutes or unmutes someone's microphone.
//
// Before, the moderator's page called session.forceMuteStream(stream) (or
// forceMuteAll), which a token with the moderator role allowed. Here the page
// asks your server, which checks the moderator's proof and calls the REST API
// with the API key.
import { ApiError, PurpleumeClient } from '@purpleume/server';

import { ROOM_RE, allow, clientIp, isModerator, json } from './_lib.js';

let client;
function api() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  return (client ??= new PurpleumeClient({ apiSecret }));
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  const rest = api();
  if (!rest) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);

  const body = await request.json().catch(() => null);
  const { room, identity, moderatorProof, target, muted } = body ?? {};
  if (typeof room !== 'string' || !ROOM_RE.test(room) || typeof target !== 'string' || !target || typeof muted !== 'boolean') {
    return json({ error: 'room, target and muted are required' }, 400);
  }
  if (!isModerator(room, identity, moderatorProof)) return json({ error: 'only the moderator may mute others' }, 403);

  // purpleume:excerpt start
  try {
    // Was: session.forceMuteStream(stream) on the moderator's page.
    // The mute holds for this identity and source until the room closes:
    // publishing again or rejoining does not lift it, and the participant
    // cannot unmute themselves. `muted: false` lifts it, which Vonage's
    // force mute left to the participant.
    await rest.participants.mute(room, target, { muted, sources: ['microphone'] });
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return json({ error: 'not in the room' }, 404);
    throw err;
  }
  return json({ ok: true, target, muted });
  // purpleume:excerpt end
}
