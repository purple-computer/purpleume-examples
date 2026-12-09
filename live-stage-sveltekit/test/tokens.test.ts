import { AccessToken, decodeToken } from '@purpleume/server';
import { expect, test } from 'vitest';

import type { Viewer } from '../src/lib/server/store.ts';
import { HOST_IDENTITY, ROOM, STUDIO_IDENTITY, WHIP_HOURS, hostToken, viewerToken, whipToken } from '../src/lib/server/tokens.ts';
import { API_SECRET } from './secrets.ts';

const tokens = new AccessToken({ apiSecret: API_SECRET });
const viewer: Viewer = { id: 'v-00000000-0000-0000-0000-000000000001', name: 'Ann', state: 'audience', stageIdentity: '', raisedAt: 0, seen: 0 };

test('a viewer in the audience can watch and publish nothing', () => {
  for (const state of ['audience', 'raised'] as const) {
    const { claims } = decodeToken(viewerToken(tokens, { ...viewer, state }));
    expect(claims).toMatchObject({ room: ROOM, sub: viewer.id, name: 'Ann' });
    expect(claims.grants).toEqual({ publish: false, subscribe: true, sources: [], message: false });
    expect(claims.exp - claims.iat).toBe(600);
  }
});

test('a guest on stage publishes camera and microphone under the stage identity, moderated', () => {
  const identity = `${viewer.id}.stage-1234abcd`;
  const { claims } = decodeToken(viewerToken(tokens, { ...viewer, name: '', state: 'stage', stageIdentity: identity }));
  expect(claims).toMatchObject({ room: ROOM, sub: identity, name: 'Guest', moderation: true });
  expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
});

test('the host publishes camera and microphone; the OBS token lasts the broadcast and does not subscribe', () => {
  const host = decodeToken(hostToken(tokens)).claims;
  expect(host).toMatchObject({ room: ROOM, sub: HOST_IDENTITY, moderation: true });
  expect(host.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });

  const obs = decodeToken(whipToken(tokens)).claims;
  expect(obs).toMatchObject({ room: ROOM, sub: STUDIO_IDENTITY, moderation: true });
  expect(obs.grants).toEqual({ publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false });
  expect(obs.exp - obs.iat).toBe(WHIP_HOURS * 3600);
});

test('every token can name another room (ROOM_NAME)', () => {
  for (const token of [viewerToken(tokens, viewer, 'e2e-room'), hostToken(tokens, 'e2e-room'), whipToken(tokens, 'e2e-room')]) {
    expect(decodeToken(token).claims.room).toBe('e2e-room');
  }
});
