// POST /api/host {"room", "seat", "action", "identity"}: what the host of a
// room asked your signaling server to do to another peer.
//
// Before, your server found the peer's producers and transports in its own
// maps and paused or closed them on the worker. Here a page cannot touch
// anyone else's media: it asks this function, which checks that the seat is
// a host's and then calls the REST API with the API key.
import { PurpleumeClient } from '@purpleume/server';

import { IDENTITY_RE, allow, clientIp, identityOf, isHost, json } from './_lib.js';

// What the host's menu did on the SFU, and what each entry does here. A
// server mute holds for that identity and source until the room closes,
// even if the peer publishes again or rejoins; only the server lifts it.
export const ACTIONS = {
  'pause-mic': { muted: true, sources: ['microphone'] }, // was: micProducer.pause() and a producerPaused notification
  'pause-webcam': { muted: true, sources: ['camera'] }, // was: webcamProducer.pause()
  resume: { muted: false, sources: ['microphone', 'camera'] }, // was: producer.resume()
  'close-peer': null, // was: closing the peer's transports and its protoo connection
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
  if (!isHost(me)) return json({ error: 'hosts only' }, 403);
  const action = typeof body?.action === 'string' && Object.hasOwn(ACTIONS, body.action) ? body.action : null;
  if (!action) return json({ error: `action: one of ${Object.keys(ACTIONS).join(', ')}` }, 400);
  const target = typeof body?.identity === 'string' && IDENTITY_RE.test(body.identity) ? body.identity : null;
  if (!target || target === me) return json({ error: 'identity: someone else in the room' }, 400);

  try {
    // With { ban: true } the identity stays out until its tokens expire.
    if (action === 'close-peer') await rest().participants.remove(room, target);
    else await rest().participants.mute(room, target, ACTIONS[action]);
  } catch (err) {
    // not_found: the room is not open, or that peer is not in it.
    if (err?.code === 'not_found') return json({ error: 'not in the room' }, 404);
    throw err;
  }
  console.log(`[host] ${me} ${action} ${target} in ${room}`);
  return json({ ok: true, action, identity: target });
}
