import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeToken } from '@purpleume/server';

import { GRANTS, handle, TOKEN_TTL } from '../lib/api.mjs';
import { newMeetingId, roomOf, seal, unseal } from '../lib/meetings.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const apiSecret = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const settings = { apiSecret, hostPasscode: 'host passcode for tests' };

function post(path, body, ticket, s = settings) {
  const headers = { 'content-type': 'application/json' };
  if (ticket) headers.authorization = `Bearer ${ticket}`;
  return handle(new Request(`http://127.0.0.1:3001${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }), s);
}

async function ticketFor(id, name) {
  const res = await post(`/api/meetings/${id}/join`, { name });
  assert.equal(res.status, 200);
  return (await res.json()).ticket;
}

test('a meeting id made by the server names a room; a changed or made-up one does not', () => {
  const id = newMeetingId(apiSecret);
  assert.match(roomOf(apiSecret, id), /^meet-[a-z0-9]{10}$/);
  const [random, tag] = id.split('-');
  const other = random.slice(0, 9) + (random[9] === 'a' ? 'b' : 'a');
  assert.equal(roomOf(apiSecret, `${other}-${tag}`), null);
  for (const bad of ['', 'meet', `${random}-000000000000`, random, 42, null]) assert.equal(roomOf(apiSecret, bad), null, String(bad));
  assert.equal(roomOf(`${apiSecret}x`, id), null);
});

test('only the host passcode creates a meeting, and the link opens the app', async () => {
  assert.equal((await post('/api/meetings', { passcode: 'wrong' })).status, 403);
  assert.equal((await post('/api/meetings', {})).status, 403);
  const res = await post('/api/meetings', { passcode: settings.hostPasscode });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const { id, link } = await res.json();
  assert.equal(link, `groupcall://m/${id}`);
  assert.notEqual(roomOf(apiSecret, id), null);
});

test('a short host passcode in the environment is a setting error, not an open door', async () => {
  const res = await post('/api/meetings', { passcode: 'short' }, undefined, { apiSecret, hostPasscode: 'short' });
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /HOST_PASSCODE/);
});

test('joining with a name gives a ticket, and the ticket a token for the meeting room', async () => {
  const id = newMeetingId(apiSecret);
  const ticket = await ticketFor(id, '  Ana\u0000 ');
  const res = await post(`/api/meetings/${id}/token`, undefined, ticket);
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.room, roomOf(apiSecret, id));
  assert.match(claims.sub, /^u-[0-9a-f-]{36}$/);
  assert.equal(claims.name, 'Ana');
  assert.equal(claims.exp - claims.iat, TOKEN_TTL);
  assert.deepEqual(claims.grants, GRANTS);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone', 'screen']);
  assert.equal(claims.grants.message, false);
});

test('the same ticket keeps its identity; two people get two', async () => {
  const id = newMeetingId(apiSecret);
  const sub = async (t) => decodeToken((await (await post(`/api/meetings/${id}/token`, undefined, t)).json()).token).claims.sub;
  const a = await ticketFor(id, 'Ana');
  assert.equal(await sub(a), await sub(a));
  assert.notEqual(await sub(await ticketFor(id, 'Ben')), await sub(a));
});

test('no token without a ticket, with a forged one, or with the ticket of another meeting', async () => {
  const id = newMeetingId(apiSecret);
  assert.equal((await post(`/api/meetings/${id}/token`)).status, 401);
  assert.equal((await post(`/api/meetings/${id}/token`, undefined, seal(`${apiSecret}x`, { meeting: id, identity: 'u-x', name: 'Eve' }))).status, 401);
  const other = await ticketFor(newMeetingId(apiSecret), 'Ana');
  assert.equal((await post(`/api/meetings/${id}/token`, undefined, other)).status, 403);
  assert.equal((await post('/api/meetings/abcdefghij-000000000000/token', undefined, other)).status, 404);
});

test('a name is required, only for a meeting this server made; other paths and methods are refused', async () => {
  const id = newMeetingId(apiSecret);
  assert.equal((await post(`/api/meetings/${id}/join`, { name: '   ' })).status, 400);
  assert.equal((await post('/api/meetings/abcdefghij-000000000000/join', { name: 'Ana' })).status, 404);
  assert.equal((await post(`/api/meetings/${id}/other`, {})).status, 404);
  const get = await handle(new Request(`http://127.0.0.1:3001/api/meetings/${id}/token`), settings);
  assert.equal(get.status, 405);
});

test('an expired ticket is no ticket; without the API key secret the server says what to set', async () => {
  assert.equal(unseal(apiSecret, seal(apiSecret, { meeting: 'm' }, Date.now() - 13 * 3600 * 1000)), null);
  const res = await post('/api/meetings', { passcode: 'x' }, undefined, { apiSecret: '', hostPasscode: '' });
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
});
