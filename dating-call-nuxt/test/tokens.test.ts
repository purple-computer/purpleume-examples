import { AccessToken, decodeToken } from '@purpleume/server';
import { expect, test } from 'vitest';

import { mintCallToken } from '../server/lib/tokens';
import { API_SECRET } from './secrets';

test('a call token is for one room and one user, with camera, microphone and moderation, and no messages', () => {
  const tokens = new AccessToken({ apiSecret: API_SECRET });
  const { header, claims } = decodeToken(mintCallToken(tokens, 'call-1', { id: 'sam', name: 'Sam' }));
  expect(header.kid).toBe(tokens.keyId);
  expect(claims.room).toBe('call-1');
  expect(claims.sub).toBe('sam');
  expect(claims.name).toBe('Sam');
  expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  expect(claims.moderation).toBe(true);
  expect(claims.exp - claims.iat).toBe(600);
});
