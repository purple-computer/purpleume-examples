// Helpers of the functions in api/: responses, the session cookie, the
// purpleUMe clients and the webinar's rules. Vercel does not turn files whose
// name starts with "_" into functions. Server-side only: the API key secret
// never reaches a browser.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { AccessToken, PurpleumeClient } from '@purpleume/server';

/** A missing setting: answered as a 500 that says what to set. */
export class ConfigError extends Error {}

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

/** Runs a handler; a missing setting becomes a 500 that says what to do. */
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

/** Vercel and server/index.ts both put the client's address first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

// --- The session -----------------------------------------------------------
// A small JSON value in a signed, HttpOnly cookie. The key is derived from the
// API key secret, so nothing else needs configuring. Replace it with your own
// sign-in; what matters is that the token route reads who the visitor is from
// here, never from the request body.

export const COOKIE = 'webinar';
const SESSION_SECONDS = 12 * 3600;

function mac(kind, value) {
  return createHmac('sha256', apiSecret()).update(`webinar-angular ${kind}\n${value}`).digest('base64url');
}

function same(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The cookie's value: "<base64url JSON>.<mac>", with an expiry inside. */
export function sessionValue(data, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${body}.${mac('session', body)}`;
}

export function cookieHeader(data) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${sessionValue(data)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

/** The session {id, name, role} of a request, or null when missing, forged or expired. */
export function sessionOf(request, now = Date.now()) {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m || !same(m[2], mac('session', m[1]))) return null;
  const data = JSON.parse(Buffer.from(m[1], 'base64url').toString());
  return data.exp * 1000 > now ? { id: data.id, name: data.name, role: data.role } : null;
}

/** The role is part of the identity, so pages know whom to send questions to. */
export function identityOf(session) {
  return `${session.role}-${session.id}`;
}

// --- purpleUMe -------------------------------------------------------------

let tokens;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

let client;
/** The REST client; the tests pass a stand-in with setRest. */
export function rest() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c) {
  client = c;
}

/** True for the REST API's not_found: the room is not open. */
export function notFound(err) {
  return err?.code === 'not_found';
}

// --- The webinar -----------------------------------------------------------

/** One room per deployment. Set WEBINAR_ROOM to run another webinar. */
export function roomName() {
  return process.env.WEBINAR_ROOM || 'webinar';
}

/** True when the passcode is PRESENTER_PASSCODE. Without one of 12 or more characters, nobody can present. */
export function presenterPasscode(given) {
  const want = process.env.PRESENTER_PASSCODE ?? '';
  if (want.length < 12) {
    console.error('Set PRESENTER_PASSCODE to at least 12 characters (see .env.example).');
    return false;
  }
  return typeof given === 'string' && same(mac('pass', given), mac('pass', want));
}

/** Wrong passcodes allowed per address in ten minutes. */
export const TRIES = 10;

/** Counts a wrong passcode; true once an address has tried too often. */
export async function tooManyTries(store, ip) {
  const window = Math.floor(Date.now() / 600_000);
  return (await store.incr(`tries:${ip}:${window}`, 600)) > TRIES;
}

export const MAX_QUESTION = 300;
const STAGE_MAX = 50;
const WEEK = 7 * 24 * 3600;

/** The questions on stage, newest first, with their vote counts. */
export async function stage(store) {
  const list = await store.list(`stage:${roomName()}`);
  return Promise.all(list.map(async (q) => ({ ...q, votes: Number((await store.get(`votes:${q.key}`)) ?? 0) })));
}

/** Puts a question on stage once; false when it was already there. */
export async function putOnStage(store, q) {
  if (!(await store.add(`staged:${q.key}`, 1, WEEK))) return false;
  await store.push(`stage:${roomName()}`, q, STAGE_MAX);
  return true;
}

/** Counts one vote per identity; the new count, or null when this identity had voted already. */
export async function vote(store, key, identity) {
  if (!(await store.add(`voted:${key}:${identity}`, 1, WEEK))) return null;
  return store.incr(`votes:${key}`);
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Text from a visitor: trimmed, without control characters, at most `max` characters; "" when unusable. */
export function cleanText(value, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && !CONTROL.test(text) ? [...text].slice(0, max).join('') : '';
}
