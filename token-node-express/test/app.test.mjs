import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { decodeToken, signWebhook } from '@purpleume/server';

import { createApp, GRANTS, sessionCodec, TOKEN_TTL } from '../app.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const apiSecret = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const logged = [];
const config = {
  apiSecret,
  webhookSecret: 'whsec_test',
  hostPasscode: 'host passcode 123',
  viewerPasscode: 'viewer passcode 456',
  rooms: ['lobby', 'standup'],
  corsOrigins: ['https://app.example.com'],
  limitPerMinute: 1000,
  log: (line) => logged.push(line),
};

let server;
let base;
before(async () => {
  server = createApp(config).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body, headers = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

async function signIn(passcode) {
  const res = await post('/login', { name: 'Ada', passcode });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

test('healthz answers 200', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test('a wrong passcode does not sign in', async () => {
  assert.equal((await post('/login', { name: 'Ada', passcode: 'nope' })).status, 401);
  assert.equal((await post('/login', { name: '', passcode: config.hostPasscode })).status, 400);
});

test('/token needs a session', async () => {
  assert.equal((await post('/token', { room: 'lobby' })).status, 401);
  assert.equal((await post('/token', { room: 'lobby' }, { cookie: 'session=forged.value' })).status, 401);
});

test('a host gets a short token with host grants for an allowed room', async () => {
  const cookie = await signIn(config.hostPasscode);
  const res = await post('/token', { room: 'standup', identity: 'admin', grants: { publish: true } }, { cookie });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  const { claims } = decodeToken(body.token);
  assert.equal(claims.room, 'standup');
  assert.match(claims.sub, /^user-[0-9a-f]{12}$/); // from the session, not the body
  assert.equal(claims.name, 'Ada');
  assert.equal(claims.exp - claims.iat, TOKEN_TTL);
  assert.deepEqual(claims.grants, GRANTS.host);
});

test('the identity stays the same for every token of a session', async () => {
  const cookie = await signIn(config.hostPasscode);
  const a = decodeToken((await (await post('/token', { room: 'lobby' }, { cookie })).json()).token).claims;
  const b = decodeToken((await (await post('/token', { room: 'lobby' }, { cookie })).json()).token).claims;
  assert.equal(a.sub, b.sub);
  assert.notEqual(a.jti, b.jti);
});

test('a viewer gets publish false', async () => {
  const cookie = await signIn(config.viewerPasscode);
  const { token } = await (await post('/token', { room: 'lobby' }, { cookie })).json();
  assert.deepEqual(decodeToken(token).claims.grants, { publish: false, subscribe: true, sources: [], message: false });
});

test('rooms outside the list and bad names are refused', async () => {
  const cookie = await signIn(config.hostPasscode);
  assert.equal((await post('/token', { room: 'other' }, { cookie })).status, 403);
  assert.equal((await post('/token', { room: 'no spaces' }, { cookie })).status, 400);
});

test('an expired or tampered session is refused', () => {
  const codec = sessionCodec(apiSecret);
  const old = codec.encode({ id: 'user-1', name: 'A', role: 'host', exp: Date.now() - 1 });
  assert.equal(codec.decode(old), null);
  const good = codec.encode({ id: 'user-1', name: 'A', role: 'host', exp: Date.now() + 60_000 });
  assert.equal(codec.decode(good).id, 'user-1');
  const [data, sig] = good.split('.');
  const changed = Buffer.from(JSON.stringify({ id: 'user-1', name: 'A', role: 'host', exp: Date.now() + 60_000, x: 1 })).toString('base64url');
  assert.equal(codec.decode(`${changed}.${sig}`), null);
  assert.equal(codec.decode(`${data}.x${sig.slice(1)}`), null);
  assert.equal(sessionCodec('pum_sk_other').decode(good), null);
});

test('CORS allows the listed origin only', async () => {
  const pre = (origin) => fetch(`${base}/token`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' } });
  assert.equal((await pre('https://app.example.com')).headers.get('access-control-allow-origin'), 'https://app.example.com');
  assert.equal((await pre('https://evil.example')).headers.get('access-control-allow-origin'), null);
});

test('the rate limit answers 429', async () => {
  const strict = createApp({ ...config, limitPerMinute: 2 }).listen(0);
  await new Promise((r) => strict.once('listening', r));
  const url = `http://127.0.0.1:${strict.address().port}/token`;
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await fetch(url, { method: 'POST' })).status);
  strict.close();
  assert.deepEqual(codes, [401, 401, 429]);
});

test('without the settings, /token says what is missing', async () => {
  const bare = createApp({ ...config, apiSecret: '', hostPasscode: '' }).listen(0);
  await new Promise((r) => bare.once('listening', r));
  const res = await fetch(`http://127.0.0.1:${bare.address().port}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const health = await fetch(`http://127.0.0.1:${bare.address().port}/healthz`);
  bare.close();
  assert.equal(res.status, 500);
  assert.equal(health.status, 200);
});

test('a signed webhook is accepted once; a bad signature is refused', async () => {
  const body = JSON.stringify({ id: 'evt_1', type: 'participant.joined', created: 1, data: { room: { name: 'lobby' }, participant: { identity: 'user-1' } } });
  const signed = { 'purpleume-signature': signWebhook(body, 'whsec_test', new Date()) };
  logged.length = 0;
  assert.equal((await post('/webhooks', body, signed)).status, 204);
  assert.equal((await post('/webhooks', body, signed)).status, 204);
  assert.deepEqual(logged, ['webhook participant.joined lobby user-1']);
  assert.equal((await post('/webhooks', body, { 'purpleume-signature': signWebhook(body, 'whsec_other', new Date()) })).status, 400);
  // Re-encoded JSON is not the signed bytes.
  assert.equal((await post('/webhooks', JSON.stringify(JSON.parse(body), null, 1), signed)).status, 400);
});
