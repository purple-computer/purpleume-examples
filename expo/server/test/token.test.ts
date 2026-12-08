import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleToken, type Settings } from '../lib/token.ts';

// A well-formed secret for the tests, not a real key.
const settings: Settings = { apiSecret: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`, passcode: 'correct horse battery' };

function request(body: unknown, passcode: string | null = settings.passcode!, method = 'POST'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (passcode !== null) headers.authorization = `Bearer ${passcode}`;
  return new Request('http://127.0.0.1:3001/api/token', { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined });
}

function claims(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

test('a token for the room, with a new identity and the name', async () => {
  const res = await handleToken(request({ room: 'expo', name: 'Ada' }), settings);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = (await res.json()) as { token: string; identity: string };
  assert.match(body.identity, /^user-[0-9a-f]{16}$/);
  const c = claims(body.token);
  assert.equal(c.room, 'expo');
  assert.equal(c.sub, body.identity);
  assert.equal(c.name, 'Ada');
});

test('a fresh token keeps the identity the app sends back', async () => {
  const res = await handleToken(request({ room: 'expo', name: 'Ada', identity: 'user-0123456789abcdef' }), settings);
  const body = (await res.json()) as { token: string; identity: string };
  assert.equal(body.identity, 'user-0123456789abcdef');
  assert.equal(claims(body.token).sub, 'user-0123456789abcdef');
});

test('camera and microphone only, no messages', async () => {
  const body = (await (await handleToken(request({ room: 'expo', name: 'Ada' }), settings)).json()) as { token: string };
  const text = JSON.stringify(claims(body.token));
  assert.match(text, /camera/);
  assert.match(text, /microphone/);
  assert.doesNotMatch(text, /screen/);
});

test('no passcode or a wrong one: 401', async () => {
  assert.equal((await handleToken(request({ room: 'expo', name: 'Ada' }, null), settings)).status, 401);
  assert.equal((await handleToken(request({ room: 'expo', name: 'Ada' }, 'wrong passcode!!'), settings)).status, 401);
  assert.equal((await handleToken(request({ room: 'expo', name: 'Ada' }, ''), settings)).status, 401);
});

test('bad room, name or identity: 400', async () => {
  assert.equal((await handleToken(request({ room: '../x', name: 'Ada' }), settings)).status, 400);
  assert.equal((await handleToken(request({ room: 'a'.repeat(65), name: 'Ada' }), settings)).status, 400);
  assert.equal((await handleToken(request({ room: 'expo', name: '  ' }), settings)).status, 400);
  assert.equal((await handleToken(request({ room: 'expo', name: 'Ada', identity: 'admin' }), settings)).status, 400);
});

test('GET is refused', async () => {
  assert.equal((await handleToken(request(null, settings.passcode!, 'GET'), settings)).status, 405);
});

test('without the secret or with a short passcode, the server says so and signs nothing', async () => {
  assert.equal((await handleToken(request({ room: 'expo', name: 'Ada' }), { passcode: settings.passcode })).status, 500);
  const short = { apiSecret: settings.apiSecret, passcode: 'short' };
  assert.equal((await handleToken(request({ room: 'expo', name: 'Ada' }, 'short'), short)).status, 500);
});
