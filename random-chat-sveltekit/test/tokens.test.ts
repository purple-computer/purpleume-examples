import { AccessToken, decodeToken } from '@purpleume/server';
import { expect, test } from 'vitest';

import { mintCallToken } from '../src/lib/server/tokens.ts';
import { API_SECRET } from './secrets.ts';

test('a call token is for one room and one identity, with camera, microphone, messages and moderation', () => {
  const tokens = new AccessToken({ apiSecret: API_SECRET });
  const { header, claims } = decodeToken(mintCallToken(tokens, 'random-1', 'v-abc'));
  expect(header.kid).toBe(tokens.keyId);
  expect(claims.room).toBe('random-1');
  expect(claims.sub).toBe('v-abc');
  expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
  expect(claims.moderation).toBe(true);
  expect(claims.exp - claims.iat).toBe(600);
});
