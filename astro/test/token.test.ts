import { describe, expect, test } from 'vitest';

import { decodeToken } from '@purpleume/server';

import { allow, identityOf, issue, LIMIT, parse, seatFor } from '../src/lib/token.ts';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;

let n = 0;
const ip = () => `198.51.100.${++n}`;

describe('issue (POST /api/token)', () => {
  test('mints a token for the prefixed room, with a server-made identity and the camera and microphone only', () => {
    const { status, body } = issue(SECRET, ip(), { room: 'Lobby', name: 'Ana' });
    expect(status).toBe(200);
    const { claims } = decodeToken(body.token!);
    expect(claims.room).toBe('astro-lobby');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^guest-[0-9a-f-]{36}$/);
    expect(claims.grants?.sources).toEqual(['camera', 'microphone']);
    expect(claims.grants?.message).toBe(false);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf(SECRET, 'astro-lobby', body.seat)).toBe(claims.sub);
  });

  test('a seat brings back the same identity, in its own room only', () => {
    const first = issue(SECRET, ip(), { room: 'lobby', name: 'Ana' }).body;
    const again = issue(SECRET, ip(), { room: 'lobby', name: 'Ana', seat: first.seat }).body;
    expect(decodeToken(again.token!).claims.sub).toBe(decodeToken(first.token!).claims.sub);
    expect(issue(SECRET, ip(), { room: 'other', name: 'Ana', seat: first.seat }).status).toBe(400);
  });

  test('a forged seat, or one made with another secret, is refused', () => {
    const forged = `guest-${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}.not-the-mac`;
    expect(issue(SECRET, ip(), { room: 'lobby', name: 'Ana', seat: forged }).status).toBe(400);
    const other = seatFor(`pum_sk_01JZ0000000000000000000000_${'b'.repeat(43)}`, 'astro-lobby', `guest-${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`);
    expect(identityOf(SECRET, 'astro-lobby', other)).toBeNull();
  });

  test('room and name are checked', () => {
    for (const bad of [{ room: 'ab', name: 'x' }, { room: 'has space', name: 'x' }, { room: '../admin', name: 'x' }, { room: 'lobby', name: '' }, { room: 'lobby', name: 'x'.repeat(41) }, { room: 'lobby', name: 'a\nb' }, null]) {
      expect(parse(bad)).toHaveProperty('error');
      expect(issue(SECRET, ip(), bad).status).toBe(400);
    }
    expect(parse({ room: ' Team-1 ', name: ' Ana ' })).toEqual({ room: 'team-1', name: 'Ana', seat: undefined });
  });

  test('without the secret it answers 500 and says what to set', () => {
    const { status, body } = issue(undefined, ip(), { room: 'lobby', name: 'Ana' });
    expect(status).toBe(500);
    expect(body.error).toMatch(/PURPLEUME_API_SECRET/);
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const addr = '192.0.2.77';
    for (let i = 0; i < LIMIT; i++) expect(issue(SECRET, addr, { room: 'lobby', name: 'Ana' }).status).toBe(200);
    expect(issue(SECRET, addr, { room: 'lobby', name: 'Ana' }).status).toBe(429);
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });
});
