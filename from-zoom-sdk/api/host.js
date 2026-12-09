// POST /api/host {"topic", "seat", "action", "identity"?}: what the host of
// a Zoom Video SDK session did from the client, done by your server.
//
// In Zoom, the host's client called stream.muteAudio(userId),
// client.removeUser(userId) or client.leave(true), and Zoom checked the
// host role carried in the signature. Here a page cannot mute or remove
// anyone: it asks this function, which checks that the seat is a host's and
// then calls the REST API with the API key.
import { PurpleumeClient } from '@purpleume/server';

import { roomForTopic } from './_zoom.js';
import { IDENTITY_RE, allow, clientIp, identityOf, isHost, json } from './_lib.js';

// The host's calls in Zoom and what each one does here. A server mute holds
// for that identity and source until the room closes, even if they publish
// again or rejoin; only the server lifts it ("allow").
export const ACTIONS = {
  mute: { muted: true, sources: ['microphone'] }, // was: stream.muteAudio(userId)
  allow: { muted: false, sources: ['microphone'] }, // was: stream.unmuteAudio(userId)
  remove: null, // was: client.removeUser(userId)
  end: null, // was: client.leave(true), which ended the session for everyone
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
  let room;
  try {
    room = roomForTopic(typeof body?.topic === 'string' ? body.topic.trim() : '');
  } catch {
    return json({ error: 'topic: required' }, 400);
  }
  // Who asks: the seat this server gave them, never a name the page sends.
  const me = identityOf(room, body?.seat);
  if (!me) return json({ error: 'seat: not for this session' }, 403);
  if (!isHost(me)) return json({ error: 'hosts only' }, 403);
  const action = typeof body?.action === 'string' && Object.hasOwn(ACTIONS, body.action) ? body.action : null;
  if (!action) return json({ error: `action: one of ${Object.keys(ACTIONS).join(', ')}` }, 400);

  try {
    if (action === 'end') {
      // Everyone leaves with the reason room_closed.
      await rest().rooms.close(room);
    } else {
      const target = typeof body?.identity === 'string' && IDENTITY_RE.test(body.identity) ? body.identity : null;
      if (!target || target === me) return json({ error: 'identity: someone else in the session' }, 400);
      if (action === 'remove') await rest().participants.remove(room, target);
      else await rest().participants.mute(room, target, ACTIONS[action]);
    }
  } catch (err) {
    // not_found: the room is not open, or that person is not in it.
    if (err?.code === 'not_found') return json({ error: 'not in the session' }, 404);
    throw err;
  }
  console.log(`[host] ${me} ${action}${body.identity && action !== 'end' ? ` ${body.identity}` : ''} in ${room}`);
  return json({ ok: true, action });
}
