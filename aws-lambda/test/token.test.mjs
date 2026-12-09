import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { decodeToken } from '@purpleume/server';

import { groupsOf, grantsFor, makeHandler } from '../src/token.mjs';

// A well-formed API key secret from the SDK test vectors. It belongs to no project.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

/** An HTTP API (payload 2.0) event as API Gateway sends it after the JWT authorizer. */
function event(body, claims = { sub: 'user-42', name: 'Aiko' }, base64 = false) {
  const text = JSON.stringify(body);
  return {
    version: '2.0',
    requestContext: { http: { method: 'POST' }, authorizer: claims ? { jwt: { claims } } : undefined },
    body: base64 ? Buffer.from(text).toString('base64') : text,
    isBase64Encoded: base64,
  };
}

async function call(evt, opts) {
  const res = await makeHandler({ apiSecret: async () => SECRET, ...opts })(evt);
  return { ...res, json: JSON.parse(res.body) };
}

test('a signed-in caller gets a token for the room, with the sub as identity', async () => {
  const res = await call(event({ room: 'standup' }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  const { claims } = decodeToken(res.json.token);
  assert.equal(claims.room, 'standup');
  assert.equal(claims.sub, 'user-42');
  assert.equal(claims.name, 'Aiko');
  assert.equal(claims.region, 'global');
  assert.equal(claims.exp - claims.iat, 600);
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
});

test('hosts may share the screen, viewers only watch', async () => {
  let res = await call(event({ room: 'standup' }, { sub: 'host-1', 'cognito:groups': '[hosts]' }));
  assert.deepEqual(decodeToken(res.json.token).claims.grants.sources, ['camera', 'microphone', 'screen']);
  res = await call(event({ room: 'standup' }, { sub: 'viewer-1', 'cognito:groups': '[viewers]' }));
  assert.equal(decodeToken(res.json.token).claims.grants.publish, false);
});

test('staff- rooms are refused to everybody but hosts', async () => {
  assert.equal((await call(event({ room: 'staff-weekly' }))).statusCode, 403);
  assert.equal((await call(event({ room: 'staff-weekly' }, { sub: 'h', groups: ['hosts'] }))).statusCode, 200);
});

test('no claims (no authorizer in front) is 401', async () => {
  assert.equal((await call(event({ room: 'standup' }, null))).statusCode, 401);
  assert.equal((await call(event({ room: 'standup' }, { sub: 'has space' }))).statusCode, 401);
});

test('bad room names and bodies are 400', async () => {
  for (const room of ['', 'ab', 'Has Space', 'x'.repeat(41), 42]) {
    assert.equal((await call(event({ room }))).statusCode, 400, String(room));
  }
  assert.equal((await call({ ...event({}), body: 'not json' })).statusCode, 400);
});

test('a base64 body (binary media type) is read too', async () => {
  assert.equal((await call(event({ room: 'standup' }, undefined, true))).statusCode, 200);
});

test('no secret is 500 and says nothing about it to the caller', async () => {
  const res = await call(event({ room: 'standup' }), {
    apiSecret: async () => {
      throw new Error('Set PURPLEUME_API_SECRET_ARN');
    },
  });
  assert.equal(res.statusCode, 500);
  assert.doesNotMatch(res.body, /ARN|pum_sk/);
});

test('the secret is read once per container', async () => {
  let reads = 0;
  const handler = makeHandler({ apiSecret: async () => (reads++, SECRET) });
  await handler(event({ room: 'standup' }));
  await handler(event({ room: 'standup' }));
  assert.equal(reads, 1);
});

test('groups arrive as API Gateway writes them', () => {
  assert.deepEqual(groupsOf({ 'cognito:groups': '[hosts viewers]' }), ['hosts', 'viewers']);
  assert.deepEqual(groupsOf({ groups: ['a', 'b'] }), ['a', 'b']);
  assert.deepEqual(groupsOf({}), []);
  assert.equal(grantsFor([], 'staff-x'), null);
});

test('events/token.json, the sample event for sam local invoke, works', async () => {
  const evt = JSON.parse(readFileSync(new URL('../events/token.json', import.meta.url), 'utf8'));
  const res = await call(evt);
  assert.equal(res.statusCode, 200);
  assert.equal(decodeToken(res.json.token).claims.room, 'standup');
});
