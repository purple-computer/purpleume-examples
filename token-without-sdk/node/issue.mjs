// What POST /token answers, without the HTTP part, so the tests can call it.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { keyIdFromSecret, mintToken } from './token.mjs';

const ROOM_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

function samePasscode(given, expected) {
  // Hashing first makes both sides the same length, so the comparison takes the same time.
  const a = createHash('sha256').update(String(given)).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * body: the request body as text. env: { secret, passcode }.
 * Returns { status, body }.
 */
export function issue(body, { secret, passcode }) {
  if (!passcode || passcode.length < 12) return { status: 500, body: { error: 'Set ROOM_PASSCODE to at least 12 characters' } };
  try {
    keyIdFromSecret(secret);
  } catch {
    return { status: 500, body: { error: 'Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)' } };
  }
  let req;
  try {
    req = JSON.parse(body);
  } catch {
    req = null;
  }
  if (req === null || typeof req !== 'object' || typeof req.passcode !== 'string' || typeof req.room !== 'string') {
    return { status: 400, body: { error: 'Send JSON with room and passcode' } };
  }
  // Who: whoever knows the passcode. Replace this with your own sign-in.
  if (!samePasscode(req.passcode, passcode)) return { status: 401, body: { error: 'Wrong passcode' } };
  // Which room: any valid name. Decide this from your own data in your application.
  if (!ROOM_RE.test(req.room)) return { status: 400, body: { error: 'room must be 1-128 characters of A-Z a-z 0-9 _ . : -' } };
  // The server picks the identity, so nobody can join as someone else.
  const identity = `guest-${randomBytes(4).toString('hex')}`;
  const token = mintToken(secret, { room: req.room, identity, ttl: 600 });
  return { status: 200, body: { token, identity, room: req.room } };
}
