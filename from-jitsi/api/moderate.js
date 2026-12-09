// POST /api/moderate {"room", "seat", "action", "identity"}: what a Jitsi
// moderator did from the participant menu, done by your server.
//
// In Jitsi the moderator's client sent the command over XMPP and Prosody
// checked the moderator role. Here a page cannot mute or remove anyone: it
// asks this function, which checks that the seat is a moderator's and then
// calls the REST API with the API key.
import { PurpleumeClient } from '@purpleume/server';

import { IDENTITY_RE, allow, clientIp, identityOf, isModerator, json } from './_lib.js';

// Jitsi's menu entries and what each one does here. A server mute holds for
// that identity and source until the room closes, even if they publish again
// or rejoin; only the server lifts it ("allow").
export const ACTIONS = {
  mute: { muted: true, sources: ['microphone'] }, // was: Mute
  'stop-video': { muted: true, sources: ['camera'] }, // was: Stop video
  allow: { muted: false, sources: ['microphone', 'camera'] }, // was: Ask to unmute
  kick: null, // was: Kick out
};

let client;
/** The REST client; the tests replace it. */
export function rest() {
  return (client ??= new PurpleumeClient({ apiSecret: process.env.PURPLEUME_API_SECRET }));
}
export function setRest(c) {
  client = c;
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);

  const body = await request.json().catch(() => null);
  const room = typeof body?.room === 'string' ? body.room : '';
  // Who asks: the seat this server gave them, never a name the page sends.
  const me = identityOf(room, body?.seat);
  if (!me) return json({ error: 'seat: not for this room' }, 403);
  if (!isModerator(me)) return json({ error: 'moderators only' }, 403);
  const action = typeof body?.action === 'string' && Object.hasOwn(ACTIONS, body.action) ? body.action : null;
  if (!action) return json({ error: `action: one of ${Object.keys(ACTIONS).join(', ')}` }, 400);
  const target = typeof body?.identity === 'string' && IDENTITY_RE.test(body.identity) ? body.identity : null;
  if (!target || target === me) return json({ error: 'identity: someone else in the room' }, 400);

  try {
    if (action === 'kick') await rest().participants.remove(room, target);
    else await rest().participants.mute(room, target, ACTIONS[action]);
  } catch (err) {
    // not_found: the room is not open, or that person is not in it.
    if (err?.code === 'not_found') return json({ error: 'not in the room' }, 404);
    throw err;
  }
  console.log(`[moderator] ${me} ${action} ${target} in ${room}`);
  return json({ ok: true, action, identity: target });
}
