import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';

import { bearer, verifyScheduler, verifyUser } from '../auth.mjs';

// Keys made here stand in for Google's published keys.
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
const keys = createLocalJWKSet({ keys: [jwk] });
const other = await generateKeyPair('RS256');

const sign = (claims, key = privateKey) =>
  new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuedAt().setExpirationTime('5m').sign(key);

test('bearer reads the Authorization header', () => {
  assert.equal(bearer('Bearer abc.def'), 'abc.def');
  assert.equal(bearer('Basic abc'), '');
  assert.equal(bearer(undefined), '');
});

test('a Firebase ID token for this project gives the uid and name', async () => {
  const t = await sign({ iss: 'https://securetoken.google.com/my-app', aud: 'my-app', sub: 'uid123', name: 'Aiko' });
  assert.deepEqual(await verifyUser(t, 'my-app', keys), { uid: 'uid123', name: 'Aiko' });
});

test('another project, another key or an expired token is refused', async () => {
  const otherProject = await sign({ iss: 'https://securetoken.google.com/other', aud: 'other', sub: 'u' });
  await assert.rejects(verifyUser(otherProject, 'my-app', keys));
  const otherKey = await sign({ iss: 'https://securetoken.google.com/my-app', aud: 'my-app', sub: 'u' }, other.privateKey);
  await assert.rejects(verifyUser(otherKey, 'my-app', keys));
  const expired = await new SignJWT({ iss: 'https://securetoken.google.com/my-app', aud: 'my-app', sub: 'u' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuedAt(1)
    .setExpirationTime(2)
    .sign(privateKey);
  await assert.rejects(verifyUser(expired, 'my-app', keys));
  await assert.rejects(verifyUser(otherProject, '', keys));
});

test('the scheduler token must be for this URL and from its service account', async () => {
  const want = { audience: 'https://svc.run.app/tasks/catch-up', serviceAccount: 'scheduler@my-app.iam.gserviceaccount.com' };
  const good = await sign({ iss: 'https://accounts.google.com', aud: want.audience, email: want.serviceAccount, email_verified: true });
  await verifyScheduler(good, want, keys);
  const otherSa = await sign({ iss: 'https://accounts.google.com', aud: want.audience, email: 'x@y.iam.gserviceaccount.com', email_verified: true });
  await assert.rejects(verifyScheduler(otherSa, want, keys));
  const otherAud = await sign({ iss: 'https://accounts.google.com', aud: 'https://elsewhere', email: want.serviceAccount, email_verified: true });
  await assert.rejects(verifyScheduler(otherAud, want, keys));
  // Not configured: refuse everything rather than accept any Google token.
  await assert.rejects(verifyScheduler(good, { audience: '', serviceAccount: '' }, keys));
});
