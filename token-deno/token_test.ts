// Local signing against the test vectors of the purpleUMe SDKs: the token
// signed by Deno's Web Crypto must equal the SDKs' token, byte for byte.
import { assertEquals, assertMatch, assertObjectMatch, assertRejects } from '@std/assert';

import { b64url, keyIdFromSecret, mintLocally, payloadJson, signClaims, signingSeed } from './token.ts';
import type { Claims } from './token.ts';
import extra from './testdata/extra_token_vectors.json' with { type: 'json' };
import main from './testdata/token_vectors.json' with { type: 'json' };

type Vector = { name: string; secret: string; ed25519SeedHex?: string; claims: Claims; payloadJson?: string; token: string };
const vectors = [...(main.vectors as Vector[]), ...(extra.vectors as Vector[])];
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const decode = (segment: string) => JSON.parse(atob(segment.replace(/-/g, '+').replace(/_/g, '/')));

for (const v of vectors) {
  Deno.test(`local signing matches the vector "${v.name}"`, async () => {
    if (v.ed25519SeedHex) assertEquals(hex(await signingSeed(v.secret)), v.ed25519SeedHex);
    if (v.payloadJson) assertEquals(payloadJson(v.claims), v.payloadJson);
    assertEquals(await signClaims(v.secret, v.claims), v.token);
  });
}

Deno.test('mints a token for one room and identity with the grants and the ttl', async () => {
  const secret = vectors[0].secret;
  const now = Date.UTC(2026, 11, 9);
  const token = await mintLocally(
    secret,
    { room: 'lobby', identity: 'guest-1', ttl: 600, name: 'Aiko', grants: { publish: true, sources: ['camera'], message: false } },
    now,
  );
  const [header, payload] = token.split('.');
  assertEquals(decode(header), { alg: 'EdDSA', typ: 'JWT', kid: keyIdFromSecret(secret) });
  const claims = decode(payload);
  assertObjectMatch(claims, {
    aud: 'rtc',
    sub: 'guest-1',
    room: 'lobby',
    region: 'global',
    name: 'Aiko',
    iat: now / 1000,
    exp: now / 1000 + 600,
  });
  assertEquals(claims.grants, { publish: true, sources: ['camera'], message: false });
  assertMatch(claims.jti, /^[A-Za-z0-9_-]{22}$/);
});

Deno.test('refuses a bad room, identity, ttl or secret', async () => {
  const secret = vectors[0].secret;
  await assertRejects(() => mintLocally(secret, { room: 'a room', identity: 'x', ttl: 600 }), Error, 'room');
  await assertRejects(() => mintLocally(secret, { room: 'r', identity: 'x y', ttl: 600 }), Error, 'identity');
  await assertRejects(() => mintLocally(secret, { room: 'r', identity: 'x', ttl: 30 }), Error, 'ttl');
  await assertRejects(() => mintLocally('pum_sk_nope', { room: 'r', identity: 'x', ttl: 600 }), Error, 'API key secret');
});

Deno.test('writes base64url without padding', () => {
  assertEquals(b64url(new Uint8Array([0xfb, 0xff])), '-_8');
});
