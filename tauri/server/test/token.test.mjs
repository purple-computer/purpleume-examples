import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GRANTS, handleToken, TOKEN_TTL } from '../lib/token.mjs';

// A well-formed secret for the tests, not a real key.
const settings = { apiSecret: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`, passcode: 'correct horse battery', corsOrigins: ['http://tauri.localhost', 'tauri://localhost', 'http://localhost:1420'] };

function request(body, passcode = settings.passcode, method = 'POST') {
  const headers = { 'content-type': 'application/json' };
  if (passcode !== null) headers.authorization = `Bearer ${passcode}`;
  return new Request('http://127.0.0.1:3001/api/token', { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined });
}

function claims(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

test('a token for the room, with a new identity and the name', async () => {
  const res = await handleToken(request({ room: 'team', name: 'Ada' }), settings);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = (await res.json());
  assert.match(body.identity, /^desk-[0-9a-f]{16}$/);
  const c = claims(body.token);
  assert.equal(c.room, 'team');
  assert.equal(c.sub, body.identity);
  assert.equal(c.name, 'Ada');
});

test('a fresh token keeps the identity the app sends back', async () => {
  const res = await handleToken(request({ room: 'team', name: 'Ada', identity: 'desk-0123456789abcdef' }), settings);
  const body = (await res.json());
  assert.equal(body.identity, 'desk-0123456789abcdef');
  assert.equal(claims(body.token).sub, 'desk-0123456789abcdef');
});

test('camera and microphone, no screen, no messages, for ten minutes', async () => {
  const body = await (await handleToken(request({ room: 'team', name: 'Ada' }), settings)).json();
  const c = claims(body.token);
  assert.deepEqual(c.grants, GRANTS);
  assert.deepEqual(c.grants.sources, ['camera', 'microphone']);
  assert.equal(c.grants.message, false);
  assert.equal(c.exp - c.iat, TOKEN_TTL);
});

test('no passcode or a wrong one: 401', async () => {
  assert.equal((await handleToken(request({ room: 'team', name: 'Ada' }, null), settings)).status, 401);
  assert.equal((await handleToken(request({ room: 'team', name: 'Ada' }, 'wrong passcode!!'), settings)).status, 401);
  assert.equal((await handleToken(request({ room: 'team', name: 'Ada' }, ''), settings)).status, 401);
});

test('bad room, name or identity: 400', async () => {
  assert.equal((await handleToken(request({ room: '../x', name: 'Ada' }), settings)).status, 400);
  assert.equal((await handleToken(request({ room: 'a'.repeat(65), name: 'Ada' }), settings)).status, 400);
  assert.equal((await handleToken(request({ room: 'team', name: '  ' }), settings)).status, 400);
  assert.equal((await handleToken(request({ room: 'team', name: 'Ada', identity: 'admin' }), settings)).status, 400);
});

test('GET is refused', async () => {
  assert.equal((await handleToken(request(null, settings.passcode, 'GET'), settings)).status, 405);
});

test('without the secret or with a short passcode, the server says so and signs nothing', async () => {
  assert.equal((await handleToken(request({ room: 'team', name: 'Ada' }), { passcode: settings.passcode })).status, 500);
  const short = { apiSecret: settings.apiSecret, passcode: 'short' };
  assert.equal((await handleToken(request({ room: 'team', name: 'Ada' }, 'short'), short)).status, 500);
});

test("CORS for the app's page only; the preflight answers 204", async () => {
  const pre = await handleToken(new Request('http://127.0.0.1:3001/api/token', { method: 'OPTIONS', headers: { origin: 'tauri://localhost' } }), settings);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'tauri://localhost');
  assert.match(pre.headers.get('access-control-allow-headers'), /authorization/);

  const headers = { 'content-type': 'application/json', authorization: `Bearer ${settings.passcode}`, origin: 'https://evil.example' };
  const res = await handleToken(new Request('http://127.0.0.1:3001/api/token', { method: 'POST', headers, body: JSON.stringify({ room: 'team', name: 'Ada' }) }), settings);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});
