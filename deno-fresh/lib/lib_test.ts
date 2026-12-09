// The session cookie and the token, without the framework.
import { assert, assertEquals, assertMatch } from '@std/assert';
import { decodeToken } from '@purpleume/server';

import { configError } from './config.ts';
import { openSession, samePasscode, sealSession } from './session.ts';
import { tokenFor } from './token.ts';

const SECRET = `pum_sk_01ARZ3NDEKTSV4RRFFQ69G5FAV_${'A'.repeat(43)}`;
const session = { identity: 'guest-1a2b3c4d', name: 'Aiko', room: 'standup', exp: Math.floor(Date.now() / 1000) + 600 };

Deno.test('a sealed session opens with the same secret only', () => {
  const value = sealSession(SECRET, session);
  assertEquals(openSession(SECRET, value), session);
  assertEquals(openSession(`${SECRET.slice(0, -1)}B`, value), null);
  assertEquals(openSession(SECRET, undefined), null);
  assertEquals(openSession(SECRET, 'not.a.cookie'), null);
});

Deno.test('a changed or expired session is refused', () => {
  const [, mac] = sealSession(SECRET, session).split('.');
  const forged = btoa(JSON.stringify({ ...session, room: 'someone-elses-room' })).replace(/\+/g, '-').replace(/\//g, '_').replace(
    /=+$/,
    '',
  );
  assertEquals(openSession(SECRET, `${forged}.${mac}`), null);
  const old = sealSession(SECRET, { ...session, exp: 1 });
  assertEquals(openSession(SECRET, old), null);
});

Deno.test('the passcode is compared whatever the lengths', () => {
  assert(samePasscode('correct horse battery', 'correct horse battery'));
  assert(!samePasscode('correct', 'correct horse battery'));
});

Deno.test('the token is for the room and identity of the session, with written-out grants', () => {
  const { header, claims } = decodeToken(tokenFor(SECRET, session));
  assertEquals(header.alg, 'EdDSA');
  assertEquals([claims.room, claims.sub, claims.name], ['standup', 'guest-1a2b3c4d', 'Aiko']);
  assertEquals(claims.exp - claims.iat, 600);
  assertEquals(claims.region, 'global');
  assertEquals(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
});

Deno.test('the settings say what is missing', () => {
  assertMatch(configError({ apiSecret: '', passcode: 'long enough passcode' })!, /PURPLEUME_API_SECRET/);
  assertMatch(configError({ apiSecret: SECRET, passcode: 'short' })!, /ROOM_PASSCODE/);
  assertEquals(configError({ apiSecret: SECRET, passcode: 'long enough passcode' }), null);
});
