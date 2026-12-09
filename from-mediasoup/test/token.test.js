// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode 42';
const { POST, parse, peerFor } = await import('../api/token.js');
const { identityOf, seatFor, allow, LIMIT, passcodeOk } = await import('../api/_lib.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}
const ALL = { publish: true, subscribe: true, sources: ['microphone', 'camera', 'screen'], message: true };

describe('POST /api/token', () => {
  test('a peer: one token in place of router capabilities and transport parameters', async () => {
    const res = await POST(request({ room: 'Team-Sync', name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['identity', 'seat', 'token']);
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('team-sync');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^peer-[0-9a-f-]{36}$/);
    expect(claims.metadata).toBe('{"role":"participant"}');
    expect(claims.grants).toEqual(ALL);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('team-sync', body.seat)).toBe(claims.sub);
  });

  test('a viewer only consumes', async () => {
    const body = await (await POST(request({ room: 'team-sync', name: 'Vic', viewer: true }))).json();
    const { claims } = decodeToken(body.token);
    expect(claims.sub).toMatch(/^viewer-/);
    expect(claims.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
    expect(peerFor('r', claims.sub).produce).toEqual([]);
  });

  test('the host passcode makes the host; a wrong one is refused', async () => {
    const body = await (await POST(request({ room: 'team-sync', name: 'Hana', passcode: 'host passcode 42' }))).json();
    const { claims } = decodeToken(body.token);
    expect(claims.sub).toMatch(/^host-/);
    expect(claims.metadata).toBe('{"role":"host"}');
    expect(claims.grants).toEqual(ALL);
    expect((await POST(request({ room: 'team-sync', name: 'Hana', passcode: 'guess' }))).status).toBe(403);
  });

  test('without HOST_PASSCODE (or a short one) nobody is the host', () => {
    const saved = process.env.HOST_PASSCODE;
    try {
      delete process.env.HOST_PASSCODE;
      expect(passcodeOk('')).toBe(false);
      process.env.HOST_PASSCODE = 'short';
      expect(passcodeOk('short')).toBe(false);
    } finally {
      process.env.HOST_PASSCODE = saved;
    }
  });

  test('a seat brings back the same identity and kind, in its own room only', async () => {
    const viewer = await (await POST(request({ room: 'team-sync', name: 'Vic', viewer: true }))).json();
    // The page asks again without "viewer": the seat decides, so it stays a viewer.
    const again = await (await POST(request({ room: 'team-sync', name: 'Vic', seat: viewer.seat }))).json();
    const { claims } = decodeToken(again.token);
    expect(claims.sub).toBe(viewer.identity);
    expect(claims.grants.publish).toBe(false);
    expect((await POST(request({ room: 'other', name: 'Vic', seat: viewer.seat }))).status).toBe(400);
  });

  test('a forged seat is refused', async () => {
    const forged = 'host-00000000-0000-4000-8000-000000000001.not-the-mac';
    expect(identityOf('team-sync', forged)).toBeNull();
    expect((await POST(request({ room: 'team-sync', name: 'Ana', seat: forged }))).status).toBe(400);
    expect(identityOf('team-sync', seatFor('elsewhere', 'host-00000000-0000-4000-8000-000000000001'))).toBeNull();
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

  test('without the secret it answers 500', async () => {
    vi.resetModules();
    const saved = process.env.PURPLEUME_API_SECRET;
    delete process.env.PURPLEUME_API_SECRET;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const fresh = await import('../api/token.js');
      expect((await fresh.POST(request({ room: 'team-sync', name: 'Ana' }))).status).toBe(500);
    } finally {
      process.env.PURPLEUME_API_SECRET = saved;
      vi.restoreAllMocks();
    }
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });
});
