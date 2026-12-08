import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { headerJson, keyIdFromSecret, keyMaterial, mintToken, payloadJson, publicKey, signClaims, signingSeed } from './token.mjs';
import { issue } from './issue.mjs';

const load = (f) => JSON.parse(readFileSync(new URL(`../testdata/${f}`, import.meta.url), 'utf8')).vectors;
const vectors = [...load('token_vectors.json'), ...load('extra_token_vectors.json')];

for (const v of vectors) {
  test(`vector ${v.name}`, () => {
    assert.equal(keyIdFromSecret(v.secret), v.claims.iss);
    if (v.keyMaterialHex) assert.equal(keyMaterial(v.secret).toString('hex'), v.keyMaterialHex);
    if (v.ed25519SeedHex) assert.equal(signingSeed(v.secret).toString('hex'), v.ed25519SeedHex);
    if (v.publicKey) assert.equal(publicKey(v.secret), v.publicKey);
    if (v.headerJson) assert.equal(headerJson(v.claims.iss), v.headerJson);
    assert.equal(payloadJson(v.claims), v.payloadJson);
    assert.equal(signClaims(v.secret, v.claims), v.token);
  });
}

const secret = vectors[0].secret;

test('mintToken sets the times and the region', () => {
  const token = mintToken(secret, { room: 'standup', identity: 'user-42', now: 1794700800_000 });
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  assert.equal(claims.iat, 1794700800);
  assert.equal(claims.exp, 1794700800 + 600);
  assert.equal(claims.region, 'global');
});

test('mintToken refuses a bad secret, room or ttl', () => {
  assert.throws(() => mintToken('pum_sk_nope', { room: 'a', identity: 'b' }));
  assert.throws(() => mintToken(secret, { room: 'no spaces', identity: 'b' }));
  assert.throws(() => mintToken(secret, { room: 'a', identity: 'b', ttl: 30 }));
});

const env = { secret, passcode: 'correct horse battery' };

test('POST /token needs the passcode', () => {
  assert.equal(issue(JSON.stringify({ room: 'standup', passcode: 'wrong passcode!' }), env).status, 401);
  assert.equal(issue('not json', env).status, 400);
  assert.equal(issue(JSON.stringify({ room: 'bad room', passcode: env.passcode }), env).status, 400);
});

test('POST /token gives a token for the room with an identity chosen by the server', () => {
  const out = issue(JSON.stringify({ room: 'standup', passcode: env.passcode, identity: 'admin' }), env);
  assert.equal(out.status, 200);
  const claims = JSON.parse(Buffer.from(out.body.token.split('.')[1], 'base64url').toString());
  assert.equal(claims.room, 'standup');
  assert.match(claims.sub, /^guest-[0-9a-f]{8}$/);
  assert.equal(claims.sub, out.body.identity);
});

test('POST /token answers 500 until the server is configured', () => {
  assert.equal(issue('{}', { secret: '', passcode: env.passcode }).status, 500);
  assert.equal(issue('{}', { secret, passcode: 'short' }).status, 500);
});
