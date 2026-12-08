// What /api/remove and /api/close share: who may call them, and the client.
import { PurpleumeClient } from '@purpleume/server';

import { ROOM_PREFIX, ROOM_RE, allow, identityOf, json } from './token.js';

let client;
/** The REST client. Tests replace it with setClient. */
export function api() {
  return (client ??= new PurpleumeClient({ apiSecret: process.env.PURPLEUME_API_SECRET }));
}
export function setClient(c) {
  client = c;
}

/** How long to wait between the explanation and the removal. */
export let NOTE_DELAY_MS = 500;
export function setNoteDelay(ms) {
  NOTE_DELAY_MS = ms;
}

/**
 * Checks a host request: the rate limit, the room, and a seat whose identity
 * is a host's in that room. The seat is what /api/token handed out, so only
 * someone who joined with the host passcode has one.
 * Returns { room, host, body } or { response }.
 */
export async function hostRequest(request) {
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (!allow(ip)) return { response: json({ error: 'too many requests, slow down' }, 429) };
  if (!process.env.PURPLEUME_API_SECRET) return { response: json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500) };
  const body = await request.json().catch(() => null);
  const name = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  if (!ROOM_RE.test(name)) return { response: json({ error: 'room: 3 to 40 lowercase letters, digits or dashes' }, 400) };
  const room = ROOM_PREFIX + name;
  const host = identityOf(room, body.seat);
  if (!host || !host.startsWith('host-')) return { response: json({ error: 'only a host of this room may do that' }, 403) };
  return { room, host, body };
}

/** Sends the explanation, and waits a moment so it arrives before the end. */
export async function explain(room, text, to) {
  try {
    await api().rooms.sendMessage(room, { topic: 'end-reason', payload: JSON.stringify({ text }), ...(to ? { to } : {}) });
  } catch (err) {
    // The person may have messages closed; the removal goes ahead anyway.
    console.warn('end-reason message not sent:', err.code ?? err.message);
  }
  await new Promise((r) => setTimeout(r, NOTE_DELAY_MS));
}
