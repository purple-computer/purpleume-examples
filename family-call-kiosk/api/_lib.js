// Helpers of the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

/** A missing or wrong setting: answered as a 500 that says what to set. */
export class ConfigError extends Error {}

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Turns a missing setting into a 500 that says what to do. */
export async function handle(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}

/** Vercel and server.mjs both put the client's address first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens;
/**
 * A token for the call's room. Both sides publish camera and microphone and
 * nothing else; every token of the room asks for the same 720p.
 */
export function mintCallToken(room, identity, name) {
  tokens ??= new AccessToken({ apiSecret: apiSecret() });
  return tokens.mint({
    room,
    identity,
    name,
    ttl: 600, // seconds to join; a call already going stays connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    maxResolution: '720p',
  });
}

/** An HMAC with a key of this app's own, derived from the API key secret. */
function mac(...parts) {
  return createHmac('sha256', apiSecret()).update(['family-call-kiosk', ...parts].join('\n')).digest('base64url');
}

function same(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * The caller's "seat": their identity and an HMAC of it with the call, made by
 * this server. It lets the caller's page ask about its call and get a fresh
 * token when the SDK reconnects, and nothing else.
 */
export function seatFor(callId, identity) {
  return `${identity}.${mac('seat', callId, identity)}`;
}
/** The identity in a seat made for this call, or null. */
export function identityOf(callId, seat) {
  if (typeof seat !== 'string' || typeof callId !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^family-[0-9a-f-]{36}$/.test(identity)) return null;
  return same(seat.slice(dot + 1), mac('seat', callId, identity)) ? identity : null;
}

/**
 * The kiosk's secret, typed into the tablet once at setup and sent as
 * `Authorization: Bearer ...`. Without KIOSK_SECRET (24 or more characters)
 * no device is a kiosk.
 */
export function isKiosk(request) {
  const want = process.env.KIOSK_SECRET ?? '';
  if (want.length < 24) throw new ConfigError('Set KIOSK_SECRET to 24 or more characters (see .env.example).');
  const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  return same(mac('kiosk', given), mac('kiosk', want));
}

/** The family passcode, a stand-in for your sign-in, in constant time. */
export function isFamily(passcode) {
  const want = process.env.FAMILY_PASSCODE ?? '';
  if (want.length < 12) throw new ConfigError('Set FAMILY_PASSCODE to 12 or more characters (see .env.example).');
  return typeof passcode === 'string' && same(mac('pass', passcode), mac('pass', want));
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
export const NAME_MAX = 40;
/** A display name, or null. */
export function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && [...name].length <= NAME_MAX && !CONTROL.test(name) ? name : null;
}
