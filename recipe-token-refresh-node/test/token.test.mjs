import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { decodeToken } from '@purpleume/server';

import { POST as login } from '../api/login.js';
import { POST as token } from '../api/token.js';
import { decodeSession, encodeSession, settings } from '../lib/auth.js';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const PASSCODE = 'room passcode 123';

beforeEach(() => {
  Object.assign(process.env, { PURPLEUME_API_SECRET: SECRET, ROOM_PASSCODE: PASSCODE, ROOMS: 'lobby,standup', TOKEN_TTL: '120' });
});

const req = (path, body, cookie) =>
  new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

async function signIn() {
  const res = await login(req('/api/login', { name: 'Ada', passcode: PASSCODE }));
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

test('a wrong passcode does not sign in', async () => {
  assert.equal((await login(req('/api/login', { name: 'Ada', passcode: 'nope' }))).status, 401);
  assert.equal((await login(req('/api/login', { name: '', passcode: PASSCODE }))).status, 400);
});

test('the session cookie is HttpOnly and SameSite=Lax', async () => {
  const res = await login(req('/api/login', { name: 'Ada', passcode: PASSCODE }));
  assert.match(res.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
});

test('a token needs a session and an allowed room', async () => {
  assert.equal((await token(req('/api/token', { room: 'lobby' }))).status, 401);
  const cookie = await signIn();
  assert.equal((await token(req('/api/token', { room: 'other' }, cookie))).status, 403);
});

test('the token lives TOKEN_TTL seconds and says when it expires', async () => {
  const cookie = await signIn();
  const res = await token(req('/api/token', { room: 'lobby' }, cookie));
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  const { claims } = decodeToken(body.token);
  assert.equal(claims.exp - claims.iat, 120);
  assert.equal(body.ttl, 120);
  assert.ok(Math.abs(body.expiresAt - claims.exp) <= 1);
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
});

test('every refresh is a new token for the same room and identity', async () => {
  const cookie = await signIn();
  const a = decodeToken((await (await token(req('/api/token', { room: 'lobby' }, cookie))).json()).token).claims;
  const b = decodeToken((await (await token(req('/api/token', { room: 'lobby' }, cookie))).json()).token).claims;
  assert.equal(a.sub, b.sub); // getToken must return the same identity
  assert.equal(a.room, b.room);
  assert.notEqual(a.jti, b.jti);
});

test('an ended session gets no more tokens', async () => {
  const old = encodeSession(SECRET, { id: 'user-1', name: 'Ada', exp: Date.now() - 1 });
  assert.equal((await token(req('/api/token', { room: 'lobby' }, `session=${old}`))).status, 401);
  const live = encodeSession(SECRET, { id: 'user-1', name: 'Ada', exp: Date.now() + 60_000 });
  assert.equal(decodeSession(SECRET, live).id, 'user-1');
  assert.equal(decodeSession('pum_sk_other', live), null);
  assert.equal(decodeSession(SECRET, `${live}x`), null);
});

test('TOKEN_TTL outside 60 to 86400 is refused', () => {
  assert.match(settings({ PURPLEUME_API_SECRET: SECRET, ROOM_PASSCODE: PASSCODE, TOKEN_TTL: '30' }).error, /TOKEN_TTL/);
  assert.match(settings({ PURPLEUME_API_SECRET: SECRET, ROOM_PASSCODE: PASSCODE, TOKEN_TTL: '90000' }).error, /TOKEN_TTL/);
  assert.equal(settings({ PURPLEUME_API_SECRET: SECRET, ROOM_PASSCODE: PASSCODE }).ttl, 300);
});

test('without the settings, the routes say what is missing', async () => {
  delete process.env.PURPLEUME_API_SECRET;
  assert.equal((await token(req('/api/token', { room: 'lobby' }))).status, 500);
  assert.equal((await login(req('/api/login', {}))).status, 500);
});
