import { AccessToken, decodeToken } from '@purpleume/server';
import { expect, test } from 'vitest';

import { mintRoomToken } from '../src/lib/server/tokens.ts';
import { API_SECRET } from './secrets.ts';

const tokens = new AccessToken({ apiSecret: API_SECRET });

test('a listener token receives only, in an audio room, with messages for raised hands', () => {
  const { header, claims } = decodeToken(mintRoomToken(tokens, 'talk-0123456789', 'u-listener', 'Lee', 'listener'));
  expect(header.kid).toBe(tokens.keyId);
  expect(claims).toMatchObject({ room: 'talk-0123456789', sub: 'u-listener', name: 'Lee', maxResolution: 'audio' });
  expect(claims.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
  expect(JSON.parse(claims.metadata!)).toEqual({ role: 'listener' });
  expect(claims.exp - claims.iat).toBe(600);
});

test('the host and speakers send their microphone only', () => {
  for (const role of ['host', 'speaker'] as const) {
    const { claims } = decodeToken(mintRoomToken(tokens, 'talk-0123456789', 'u-x', 'X', role));
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['microphone'], message: true });
    expect(claims.maxResolution).toBe('audio');
    expect(JSON.parse(claims.metadata!)).toEqual({ role });
  }
});
