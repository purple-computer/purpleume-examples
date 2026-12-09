import { describe, expect, test } from 'vitest';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { POST, parse, identityOf, seatFor, allow, LIMIT } = await import('../api/token.ts');

let n = 0;
function request(body: unknown, ip = `198.51.100.${++n}`): Request {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

type Answer = { token: string; seat: string; error?: string };

describe('POST /api/token', () => {
  test('mints a token for the room, with a server-made identity, camera, microphone and screen', async () => {
    const res = await POST(request({ room: 'Lobby', name: 'Ana' }));
    expect(res.status).toBe(200);
    const { token, seat } = (await res.json()) as Answer;
    const { claims } = decodeToken(token);
    expect(claims.room).toBe('solid-lobby');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^guest-[0-9a-f-]{36}$/);
    expect(claims.grants?.sources).toEqual(['camera', 'microphone', 'screen']);
    expect(claims.grants?.message).toBe(false);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('solid-lobby', seat)).toBe(claims.sub);
  });

  test('a seat brings back the same identity, in its own room only', async () => {
    const first = (await (await POST(request({ room: 'lobby', name: 'Ana' }))).json()) as Answer;
    const again = (await (await POST(request({ room: 'lobby', name: 'Ana', seat: first.seat }))).json()) as Answer;
    expect(decodeToken(again.token).claims.sub).toBe(decodeToken(first.token).claims.sub);
    expect((await POST(request({ room: 'other', name: 'Ana', seat: first.seat }))).status).toBe(400);
  });

  test('a forged seat is refused', async () => {
    const forged = `guest-${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}.not-the-mac`;
    expect(identityOf('solid-lobby', forged)).toBeNull();
    expect((await POST(request({ room: 'lobby', name: 'Ana', seat: forged }))).status).toBe(400);
    const other = seatFor('solid-elsewhere', `guest-${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`);
    expect(identityOf('solid-lobby', other)).toBeNull();
  });

  test('room and name are checked', () => {
    for (const bad of [{ room: 'ab', name: 'x' }, { room: 'has space', name: 'x' }, { room: '../admin', name: 'x' }, { room: 'lobby', name: '' }, { room: 'lobby', name: 'x'.repeat(41) }, { room: 'lobby', name: 'a\nb' }, null]) {
      expect(parse(bad)).toHaveProperty('error');
    }
    expect(parse({ room: ' Team-1 ', name: ' Ana ' })).toEqual({ room: 'team-1', name: 'Ana', seat: undefined });
  });

  test('bad input answers 400', async () => {
    expect((await POST(request({ room: 'x', name: 'Ana' }))).status).toBe(400);
    const notJson = new Request('http://localhost/api/token', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: 'nope' });
    expect((await POST(notJson)).status).toBe(400);
  });

  test('each IP address gets LIMIT requests a minute', async () => {
    const ip = '192.0.2.77';
    for (let i = 0; i < LIMIT; i++) expect((await POST(request({ room: 'lobby', name: 'Ana' }, ip))).status).toBe(200);
    expect((await POST(request({ room: 'lobby', name: 'Ana' }, ip))).status).toBe(429);
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });

  test('without the secret it answers 500 and says what to set', async () => {
    const saved = process.env.PURPLEUME_API_SECRET;
    delete process.env.PURPLEUME_API_SECRET;
    try {
      const { vi } = await import('vitest');
      vi.resetModules();
      const fresh = await import('../api/token.ts');
      const res = await fresh.POST(request({ room: 'lobby', name: 'Ana' }));
      expect(res.status).toBe(500);
      expect(((await res.json()) as Answer).error).toMatch(/PURPLEUME_API_SECRET/);
    } finally {
      process.env.PURPLEUME_API_SECRET = saved;
    }
  });
});
