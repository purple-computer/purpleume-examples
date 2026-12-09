import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { decodeToken } from '@purpleume/server';

import { createApp, GRANTS, TOKEN_TTL } from '../app.mjs';
import { newMeetingId, roomOf, seal, unseal } from '../meetings.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const apiSecret = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const hostPasscode = 'host passcode for tests';
let server;
let base;

before(async () => {
  server = createApp({ apiSecret, hostPasscode }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body, cookie) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function cookieFor(id, name) {
  const res = await post(`/api/meetings/${id}/join`, { name });
  assert.equal(res.status, 204);
  const header = res.headers.get('set-cookie');
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  return header.split(';')[0];
}

test('healthz, the pages and the browser SDK are served', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /New meeting/);
  assert.equal((await fetch(`${base}/rtc.js`)).status, 200);
  assert.equal((await fetch(`${base}/meeting.js`)).status, 200);
});

test('a meeting id made by the server names a room; a changed or made-up one does not', () => {
  const id = newMeetingId(apiSecret);
  assert.match(roomOf(apiSecret, id), /^meet-[a-z0-9]{10}$/);
  assert.notEqual(roomOf(apiSecret, newMeetingId(apiSecret)), roomOf(apiSecret, id));
  const [random, tag] = id.split('-');
  const other = random.slice(0, 9) + (random[9] === 'a' ? 'b' : 'a');
  assert.equal(roomOf(apiSecret, `${other}-${tag}`), null);
  for (const bad of ['', 'meet', `${random}-000000000000`, random, 42, null]) assert.equal(roomOf(apiSecret, bad), null, String(bad));
  // Made with another API key: not a meeting of this server.
  assert.equal(roomOf(`${apiSecret}x`, id), null);
});

test('only the host passcode creates a meeting', async () => {
  assert.equal((await post('/api/meetings', { passcode: 'wrong' })).status, 403);
  assert.equal((await post('/api/meetings', {})).status, 403);
  const res = await post('/api/meetings', { passcode: hostPasscode });
  assert.equal(res.status, 200);
  const { id, path } = await res.json();
  assert.equal(path, `/m/${id}`);
  assert.notEqual(roomOf(apiSecret, id), null);
});

test('a short host passcode in the environment is a setting error, not an open door', async () => {
  const short = createApp({ apiSecret, hostPasscode: 'short' }).listen(0);
  await new Promise((r) => short.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${short.address().port}/api/meetings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"passcode":"short"}' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /HOST_PASSCODE/);
  } finally {
    short.close();
  }
});

test('the meeting page is a 404 for an id this server did not make', async () => {
  const id = newMeetingId(apiSecret);
  assert.equal((await fetch(`${base}/m/${id}`)).status, 200);
  assert.equal((await fetch(`${base}/m/abcdefghij-000000000000`)).status, 404);
});

test('joining with a name gives a token for the meeting room, with a server-made identity', async () => {
  const id = newMeetingId(apiSecret);
  const cookie = await cookieFor(id, '  Ana\u0000 ');
  const res = await post(`/api/meetings/${id}/token`, undefined, cookie);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, roomOf(apiSecret, id));
  assert.match(claims.sub, /^u-[0-9a-f-]{36}$/);
  assert.equal(claims.name, 'Ana');
  assert.equal(claims.exp - claims.iat, TOKEN_TTL);
  assert.deepEqual(claims.grants, GRANTS);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone', 'screen']);
  assert.equal(claims.grants.message, false);
});

test('two people get two identities; the same cookie keeps its identity', async () => {
  const id = newMeetingId(apiSecret);
  const a = await cookieFor(id, 'Ana');
  const b = await cookieFor(id, 'Ben');
  const sub = async (c) => decodeToken((await (await post(`/api/meetings/${id}/token`, undefined, c)).json()).token).claims.sub;
  const first = await sub(a);
  assert.equal(await sub(a), first);
  assert.notEqual(await sub(b), first);
});

test('no token without the cookie, with a forged cookie, or with the cookie of another meeting', async () => {
  const id = newMeetingId(apiSecret);
  assert.equal((await post(`/api/meetings/${id}/token`)).status, 401);
  const forged = `group-video-call-express=${seal(`${apiSecret}x`, { meeting: id, identity: 'u-x', name: 'Eve' })}`;
  assert.equal((await post(`/api/meetings/${id}/token`, undefined, forged)).status, 401);
  const other = await cookieFor(newMeetingId(apiSecret), 'Ana');
  assert.equal((await post(`/api/meetings/${id}/token`, undefined, other)).status, 403);
  assert.equal((await post('/api/meetings/abcdefghij-000000000000/token', undefined, other)).status, 404);
});

test('a name is required, and only for a meeting this server made', async () => {
  const id = newMeetingId(apiSecret);
  assert.equal((await post(`/api/meetings/${id}/join`, { name: '   ' })).status, 400);
  assert.equal((await post(`/api/meetings/${id}/join`, {})).status, 400);
  assert.equal((await post('/api/meetings/abcdefghij-000000000000/join', { name: 'Ana' })).status, 404);
  const bad = await fetch(`${base}/api/meetings/${id}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  assert.equal(bad.status, 400);
});

test('an expired cookie is no cookie', () => {
  const value = seal(apiSecret, { meeting: 'm', identity: 'u', name: 'Ana' }, Date.now() - 13 * 3600 * 1000);
  assert.equal(unseal(apiSecret, value), null);
  assert.equal(unseal(apiSecret, seal(apiSecret, { meeting: 'm' })).meeting, 'm');
});

test('without the API key secret, the API says what to set', async () => {
  const bare = createApp({ apiSecret: '', hostPasscode }).listen(0);
  await new Promise((r) => bare.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${bare.address().port}/api/meetings`, { method: 'POST' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
    assert.equal((await fetch(`http://127.0.0.1:${bare.address().port}/healthz`)).status, 200);
  } finally {
    bare.close();
  }
});
