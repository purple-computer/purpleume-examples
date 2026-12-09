// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.MODERATOR_PASSCODE = 'moderator passcode 42';
const { POST, parse } = await import('../api/token.js');
const { identityOf, seatFor, allow, LIMIT, passcodeOk } = await import('../api/_lib.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

describe('POST /api/token', () => {
  test('a participant: the translated claims, no URL to open', async () => {
    const res = await POST(request({ room: 'Team-Sync', name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBeUndefined();
    expect(body.moderator).toBe(false);
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('team-sync');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^user-[0-9a-f-]{36}$/);
    expect(claims.metadata).toBe('{"role":"participant"}');
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('team-sync', body.seat)).toBe(claims.sub);
  });

  test('the moderator passcode makes a moderator; a wrong one is refused', async () => {
    const body = await (await POST(request({ room: 'team-sync', name: 'Mo', passcode: 'moderator passcode 42' }))).json();
    expect(body.moderator).toBe(true);
    const { claims } = decodeToken(body.token);
    expect(claims.sub).toMatch(/^mod-/);
    expect(claims.metadata).toBe('{"role":"moderator"}');
    expect((await POST(request({ room: 'team-sync', name: 'Mo', passcode: 'guess' }))).status).toBe(403);
  });

  test('without MODERATOR_PASSCODE (or a short one) nobody is a moderator', () => {
    const saved = process.env.MODERATOR_PASSCODE;
    try {
      delete process.env.MODERATOR_PASSCODE;
      expect(passcodeOk('')).toBe(false);
      process.env.MODERATOR_PASSCODE = 'short';
      expect(passcodeOk('short')).toBe(false);
    } finally {
      process.env.MODERATOR_PASSCODE = saved;
    }
  });

  test('a seat brings back the same identity and role, in its own room only', async () => {
    const mod = await (await POST(request({ room: 'team-sync', name: 'Mo', passcode: 'moderator passcode 42' }))).json();
    const again = await (await POST(request({ room: 'team-sync', name: 'Mo', seat: mod.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(mod.identity);
    expect(again.moderator).toBe(true);
    expect((await POST(request({ room: 'other', name: 'Mo', seat: mod.seat }))).status).toBe(400);
  });

  test('a forged seat is refused', async () => {
    const forged = 'mod-00000000-0000-4000-8000-000000000001.not-the-mac';
    expect(identityOf('team-sync', forged)).toBeNull();
    expect((await POST(request({ room: 'team-sync', name: 'Ana', seat: forged }))).status).toBe(400);
    expect(identityOf('team-sync', seatFor('elsewhere', 'mod-00000000-0000-4000-8000-000000000001'))).toBeNull();
  });

  test('room and name are checked', async () => {
    expect(parse({ room: 'ab', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: '../admin', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: 'team-sync', name: '' }).error).toBeTruthy();
    expect(parse({ room: 'team-sync', name: 'x'.repeat(41) }).error).toBeTruthy();
    expect(parse({ room: 'team-sync', name: 'a\nb' }).error).toBeTruthy();
    expect(parse(null).error).toBeTruthy();
    expect((await POST(request({ room: 'x', name: 'Ana' }))).status).toBe(400);
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });
});
