import { AccessToken, decodeToken } from '@purpleume/server';
import { expect, test } from 'vitest';

import { passcodeMatches } from '../src/lib/server/passcode.ts';
import { mintFor } from '../src/lib/server/tokens.ts';
import { API_SECRET } from './secrets.ts';

const tokens = new AccessToken({ apiSecret: API_SECRET });
const student = { role: 'student', code: 'K7MQ2D', identity: 's-1', name: 'Ada' } as const;

test("the teacher's token allows camera, microphone and screen, with moderation", () => {
  const { claims } = decodeToken(mintFor(tokens, { role: 'teacher', code: 'K7MQ2D', identity: 'teacher' }, 'class-1', false));
  expect(claims).toMatchObject({ room: 'class-1', sub: 'teacher', name: 'Teacher', moderation: true });
  expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
  expect(claims.exp - claims.iat).toBe(600);
});

test('a student who is not allowed to speak can watch and chat, and publish nothing', () => {
  const { claims } = decodeToken(mintFor(tokens, student, 'class-1', false));
  expect(claims).toMatchObject({ room: 'class-1', sub: 's-1', name: 'Ada', moderation: true, metadata: '{"role":"student"}' });
  expect(claims.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
});

test('a student allowed to speak gets camera and microphone, never the screen', () => {
  const { claims } = decodeToken(mintFor(tokens, student, 'class-1', true));
  expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
});

test('the passcode must match exactly', () => {
  expect(passcodeMatches('correct horse', 'correct horse')).toBe(true);
  expect(passcodeMatches('correct hors', 'correct horse')).toBe(false);
  expect(passcodeMatches('', 'correct horse')).toBe(false);
  expect(passcodeMatches(undefined, 'correct horse')).toBe(false);
  expect(passcodeMatches(['correct horse'], 'correct horse')).toBe(false);
});
