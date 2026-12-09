// Local signing against the test vectors of the purpleUMe SDKs: the token
// signed by Bun's Web Crypto must equal the SDKs' token, byte for byte.
import { describe, expect, it } from 'bun:test';

import extra from '../testdata/extra_token_vectors.json';
import main from '../testdata/token_vectors.json';
import { b64url, keyIdFromSecret, mintLocally, payloadJson, signClaims, signingSeed } from '../token.ts';
import type { Claims } from '../token.ts';

type Vector = { name: string; secret: string; ed25519SeedHex?: string; claims: Claims; payloadJson?: string; token: string };
const vectors = [...(main.vectors as Vector[]), ...(extra.vectors as Vector[])];
const decode = (segment: string) => JSON.parse(Buffer.from(segment, 'base64url').toString());

describe('local signing', () => {
  for (const v of vectors) {
    it(`matches the vector "${v.name}"`, async () => {
      if (v.ed25519SeedHex) expect(Buffer.from(await signingSeed(v.secret)).toString('hex')).toBe(v.ed25519SeedHex);
      if (v.payloadJson) expect(payloadJson(v.claims)).toBe(v.payloadJson);
      expect(await signClaims(v.secret, v.claims)).toBe(v.token);
    });
  }

  it('mints a token for one room and identity with the grants and the ttl', async () => {
    const secret = vectors[0]!.secret;
    const now = Date.UTC(2026, 11, 9);
    const token = await mintLocally(
      secret,
      { room: 'lobby', identity: 'guest-1', ttl: 600, name: 'Aiko', grants: { publish: true, sources: ['camera'], message: false } },
      now,
    );
    const [header, payload] = token.split('.');
    expect(decode(header!)).toEqual({ alg: 'EdDSA', typ: 'JWT', kid: keyIdFromSecret(secret) });
    const claims = decode(payload!);
    expect(claims).toMatchObject({ aud: 'rtc', sub: 'guest-1', room: 'lobby', region: 'global', name: 'Aiko', iat: now / 1000, exp: now / 1000 + 600 });
    expect(claims.grants).toEqual({ publish: true, sources: ['camera'], message: false });
    expect(claims.jti).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('refuses a bad room, identity, ttl or secret', async () => {
    const secret = vectors[0]!.secret;
    await expect(mintLocally(secret, { room: 'a room', identity: 'x', ttl: 600 })).rejects.toThrow(/room/);
    await expect(mintLocally(secret, { room: 'r', identity: 'x y', ttl: 600 })).rejects.toThrow(/identity/);
    await expect(mintLocally(secret, { room: 'r', identity: 'x', ttl: 30 })).rejects.toThrow(/ttl/);
    await expect(mintLocally('pum_sk_nope', { room: 'r', identity: 'x', ttl: 600 })).rejects.toThrow(/API key secret/);
  });

  it('writes base64url without padding', () => {
    expect(b64url(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
  });
});
