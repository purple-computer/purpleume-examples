import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { call, signedIn } from './helpers';
import login from '../pages/api/login';
import token from '../pages/api/token';
import { getServerSideProps } from '../pages/room/[id]';
import { COOKIE } from '../lib/session';

test('sign-in needs the passcode and a name', async () => {
  assert.equal((await call(login, { body: { name: 'Ana', passcode: 'nope' } })).status, 401);
  assert.equal((await call(login, { body: { name: '', passcode: 'correct-horse-battery' } })).status, 400);
  assert.equal((await call(login, { body: { name: 'x'.repeat(41), passcode: 'correct-horse-battery' } })).status, 400);
  assert.equal((await call(login, { method: 'GET' })).status, 405);
  const ok = await call(login, { body: { name: 'Ana', passcode: 'correct-horse-battery' } });
  assert.equal(ok.status, 204);
  assert.match(ok.headers['set-cookie'], /HttpOnly; SameSite=Lax/);
});

test('the token route needs a session, POST and a valid room', async () => {
  assert.equal((await call(token, { body: { room: 'lobby' } })).status, 401);
  const cookie = await signedIn();
  assert.equal((await call(token, { method: 'GET', headers: { cookie } })).status, 405);
  assert.equal((await call(token, { headers: { cookie }, body: { room: 'No Spaces' } })).status, 400);
  assert.equal((await call(token, { headers: { cookie }, body: { room: '../admin' } })).status, 400);
  assert.equal((await call(token, { headers: { cookie }, body: {} })).status, 400);
});

test('identity and name come from the session; grants are written out', async () => {
  const cookie = await signedIn('Ana');
  const r = await call(token, { headers: { cookie }, body: { room: 'lobby', identity: 'admin', name: 'Boss' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  const { claims } = decodeToken((r.body as { token: string }).token);
  assert.equal(claims.room, 'lobby');
  assert.match(claims.sub, /^user-[0-9a-f-]{36}$/);
  assert.equal(claims.name, 'Ana');
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  assert.ok(claims.exp - claims.iat <= 600);
  // The same session, another token: the same participant.
  const again = await call(token, { headers: { cookie }, body: { room: 'lobby' } });
  assert.equal(decodeToken((again.body as { token: string }).token).claims.sub, claims.sub);
});

test('an edited or forged cookie is refused', async () => {
  const cookie = await signedIn('Ana');
  const [payload, mac] = cookie.slice(COOKIE.length + 1).split('.');
  const edited = JSON.parse(Buffer.from(payload, 'base64url').toString());
  edited.id = 'user-someone-else';
  const forged = `${COOKIE}=${Buffer.from(JSON.stringify(edited)).toString('base64url')}.${mac}`;
  assert.equal((await call(token, { headers: { cookie: forged }, body: { room: 'lobby' } })).status, 401);
  assert.equal((await call(token, { headers: { cookie: `${COOKIE}=garbage` }, body: { room: 'lobby' } })).status, 401);
});

test('without the secret the token route says what to set', async () => {
  const cookie = await signedIn();
  const saved = process.env.PURPLEUME_API_SECRET;
  delete process.env.PURPLEUME_API_SECRET;
  try {
    const r = await call(token, { headers: { cookie }, body: { room: 'lobby' } });
    assert.equal(r.status, 500);
    assert.match((r.body as { error: string }).error, /PURPLEUME_API_SECRET/);
  } finally {
    process.env.PURPLEUME_API_SECRET = saved;
  }
});

test('the room page redirects signed-out visitors and rejects bad ids', async () => {
  type Ctx = Parameters<typeof getServerSideProps>[0];
  const ctx = (id: string, cookie = '') => ({ req: { headers: { cookie } }, params: { id } }) as unknown as Ctx;
  assert.deepEqual(await getServerSideProps(ctx('lobby')), {
    redirect: { destination: '/?next=%2Froom%2Flobby', permanent: false },
  });
  const cookie = await signedIn('Ana');
  assert.deepEqual(await getServerSideProps(ctx('Bad Room', cookie)), { notFound: true });
  assert.deepEqual(await getServerSideProps(ctx('lobby', cookie)), { props: { room: 'lobby', name: 'Ana' } });
});
