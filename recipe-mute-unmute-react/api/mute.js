// POST /api/mute {"room", "seat", "identity", "source", "muted"}: the host
// mutes another participant's microphone or camera, or lifts that mute.
//
// A mute from the server holds for that identity and source until the room
// closes, even if they publish again or rejoin. Only the server can lift it.
import { PurpleumeClient } from '@purpleume/server';

import { ROOM_RE, json, readSeat } from './_lib.js';

const SOURCES = ['microphone', 'camera'];

let client;
function defaultClient() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  return (client ??= new PurpleumeClient({ apiSecret }));
}

/** Checks the request and mutes through `api` (a PurpleumeClient). */
export async function handle(request, api) {
  if (!api) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  const body = await request.json().catch(() => null);
  const room = typeof body?.room === 'string' ? body.room : '';
  if (!ROOM_RE.test(room)) return json({ error: 'room: not valid' }, 400);

  // Who asks: the seat this server gave them, never a role flag from the page.
  const caller = readSeat(room, body.seat);
  if (!caller || caller.role !== 'host') return json({ error: 'only the host can mute others' }, 403);

  const { identity, source, muted } = body;
  if (typeof identity !== 'string' || !/^user-[0-9a-f-]{36}$/.test(identity)) {
    return json({ error: 'identity: not valid' }, 400);
  }
  if (!SOURCES.includes(source)) return json({ error: 'source: microphone or camera' }, 400);
  if (typeof muted !== 'boolean') return json({ error: 'muted: true or false' }, 400);

  try {
    await api.participants.mute(room, identity, { muted, sources: [source] });
  } catch (err) {
    // ApiError of @purpleume/server: for example not_found when they left.
    const status = err?.status === 404 ? 404 : 502;
    return json({ error: err?.code ?? 'mute failed' }, status);
  }
  return json({ ok: true });
}

export function POST(request) {
  return handle(request, defaultClient());
}
