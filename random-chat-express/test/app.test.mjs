import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { decodeToken, signWebhook } from '@purpleume/server';

import { createApp, GRANTS, TOKEN_TTL } from '../app.mjs';
import { MatchQueue } from '../queue.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const apiSecret = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const webhookSecret = 'whsec_test_0123456789abcdef';

// The REST client, replaced: the calls are recorded instead of sent.
const removed = [];
const rest = { participants: { remove: async (room, identity, params) => { removed.push([room, identity, params]); } } };
const logged = [];
let queue;
let server;
let base;

before(async () => {
  queue = new MatchQueue();
  server = createApp({ apiSecret, webhookSecret, rest, queue, holdMs: 400, limitPerMinute: 10_000, log: (l) => logged.push(l) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  removed.length = 0;
  logged.length = 0;
});

const post = (path, cookie, body, headers = {}) =>
  fetch(base + path, { method: 'POST', headers: { ...(cookie ? { cookie } : {}), ...headers }, body });

/** A visitor: the cookie the server gives on the first match request. */
async function visitor() {
  const res = await post('/api/match');
  assert.deepEqual(await res.json(), { status: 'waiting' });
  return res.headers.get('set-cookie').split(';')[0];
}

/** Two visitors who are paired, with their tokens' claims. */
async function pair() {
  const [a, b] = [await visitor(), await visitor()];
  const waiting = post('/api/match', a);
  await new Promise((r) => setTimeout(r, 50));
  const second = await (await post('/api/match', b)).json();
  const first = await (await waiting).json();
  return { a, b, first, second, ca: decodeToken(first.token).claims, cb: decodeToken(second.token).claims };
}

test('healthz answers 200', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test('the page and the browser SDK are served', async () => {
  assert.match(await (await fetch(`${base}/`)).text(), /Random video chat/);
  const sdk = await fetch(`${base}/rtc.js`);
  assert.equal(sdk.status, 200);
  assert.match(sdk.headers.get('content-type'), /javascript/);
});

test('alone, a match request is held and then answers waiting', async () => {
  const started = Date.now();
  const res = await post('/api/match');
  assert.deepEqual(await res.json(), { status: 'waiting' });
  assert.ok(Date.now() - started >= 350, 'held for the hold time');
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('two visitors are paired into one room, each with their own token', async () => {
  const { first, second, ca, cb } = await pair();
  assert.equal(first.status, 'matched');
  assert.equal(first.room, second.room);
  assert.match(ca.room, /^rc-[0-9a-f-]{36}$/);
  assert.equal(ca.room, cb.room);
  assert.notEqual(ca.sub, cb.sub);
  assert.match(ca.sub, /^v-[0-9a-f]{32}$/);
  assert.deepEqual(ca.grants, GRANTS);
  assert.equal(ca.moderation, true);
  assert.equal(ca.exp - ca.iat, TOKEN_TTL);
});

test('/api/token gives a token for the current call only', async () => {
  assert.equal((await post('/api/token')).status, 404);
  assert.equal((await post('/api/token', 'rc-visitor=u-forged')).status, 404);
  const { a, ca } = await pair();
  const again = decodeToken((await (await post('/api/token', a)).json()).token).claims;
  assert.equal(again.room, ca.room);
  assert.equal(again.sub, ca.sub);
  await post('/api/leave', a);
  assert.equal((await post('/api/token', a)).status, 404, 'no token after leaving');
});

test('report removes the partner with a ban and keeps them out of matching', async () => {
  const { a, b, ca, cb } = await pair();
  assert.equal((await post('/api/report', a)).status, 204);
  assert.deepEqual(removed, [[ca.room, cb.sub, { ban: true }]]);
  assert.match(logged[0], /"event":"report"/);
  const res = await post('/api/match', b);
  assert.equal(res.status, 403);
  assert.equal((await post('/api/token', b)).status, 404);
  // Without a call there is nobody to report.
  assert.equal((await post('/api/report')).status, 404);
});

test('a moderation.flagged webhook removes and bans the flagged participant, once per event id', async () => {
  const { b, ca, cb } = await pair();
  const body = JSON.stringify({
    id: 'evt_flag_1', type: 'moderation.flagged', created: 1796000000, region: 'global', project: 'prj_test', apiVersion: '2026-11-01',
    data: {
      incidentId: 'inc_1', room: { name: ca.room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity: cb.sub },
      track: { sid: 'tr_1', kind: 'video', source: 'camera' }, category: 'violence', score: 0.9, action: 'block', processedIn: 'ams',
    },
  });
  const headers = { 'content-type': 'application/json', 'purpleume-signature': signWebhook(body, webhookSecret, new Date()) };
  assert.equal((await post('/webhooks/purpleume', null, body, headers)).status, 204);
  assert.equal((await post('/webhooks/purpleume', null, body, headers)).status, 204);
  assert.deepEqual(removed, [[ca.room, cb.sub, { ban: true }]], 'a repeated delivery is handled once');
  assert.equal((await post('/api/match', b)).status, 403);
});

test('a webhook with a wrong signature or re-encoded body is refused', async () => {
  const body = JSON.stringify({ id: 'evt_2', type: 'room.started', created: 1796000000, region: 'global', project: 'prj_test', apiVersion: '2026-11-01', data: { room: { name: 'x', sid: 'rm_2' } } });
  const wrong = { 'purpleume-signature': signWebhook(body, 'whsec_other', new Date()) };
  assert.equal((await post('/webhooks/purpleume', null, body, wrong)).status, 400);
  const signed = { 'purpleume-signature': signWebhook(body, webhookSecret, new Date()) };
  assert.equal((await post('/webhooks/purpleume', null, JSON.stringify(JSON.parse(body), null, 1), signed)).status, 400);
  assert.equal((await post('/webhooks/purpleume', null, body)).status, 400);
  assert.deepEqual(removed, []);
});

test('without the secret, healthz works and the API says what to set', async () => {
  const bare = createApp({ apiSecret: '' }).listen(0);
  await new Promise((r) => bare.once('listening', r));
  const url = `http://127.0.0.1:${bare.address().port}`;
  try {
    assert.equal((await fetch(`${url}/healthz`)).status, 200);
    const res = await fetch(`${url}/api/match`, { method: 'POST' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
  } finally {
    bare.close();
  }
});
