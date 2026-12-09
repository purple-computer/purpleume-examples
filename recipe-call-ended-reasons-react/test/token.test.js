// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { POST, parse } = await import('../api/token.js');
const { identityOf, seatFor, allow, LIMIT, hostPasscode } = await import('../api/_lib.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

describe('POST /api/token', () => {
  test('mints a guest token that receives messages but cannot send them', async () => {
    const res = await POST(request({ room: 'Lobby', name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('ended-lobby');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^guest-[0-9a-f-]{36}$/);
    expect(body).toMatchObject({ identity: claims.sub, host: false });
    expect(claims.grants).toMatchObject({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('ended-lobby', body.seat)).toBe(claims.sub);
  });

  test('a seat brings back the same identity (reconnect, Rejoin), in its own room only', async () => {
    const first = await (await POST(request({ room: 'lobby', name: 'Ana' }))).json();
    const again = await (await POST(request({ room: 'lobby', name: 'Ana', seat: first.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect((await POST(request({ room: 'other', name: 'Ana', seat: first.seat }))).status).toBe(400);
  });

  test('a forged seat is refused', async () => {
    const forged = 'guest-00000000-0000-4000-8000-000000000001.not-the-mac';
    expect(identityOf('ended-lobby', forged)).toBeNull();
    expect((await POST(request({ room: 'lobby', name: 'Ana', seat: forged }))).status).toBe(400);
    expect(identityOf('ended-lobby', seatFor('ended-elsewhere', 'guest-00000000-0000-4000-8000-000000000001'))).toBeNull();
  });

  test('the host passcode gives a host identity; a wrong one is refused', async () => {
    process.env.HOST_PASSCODE = 'correct-horse-battery';
    try {
      const body = await (await POST(request({ room: 'lobby', name: 'Ana', passcode: 'correct-horse-battery' }))).json();
      expect(body.host).toBe(true);
      expect(decodeToken(body.token).claims.sub).toMatch(/^host-/);
      // The seat brings the host back as the host, without the passcode.
      const again = await (await POST(request({ room: 'lobby', name: 'Ana', seat: body.seat }))).json();
      expect(decodeToken(again.token).claims.sub).toBe(body.identity);
      expect((await POST(request({ room: 'lobby', name: 'Ana', passcode: 'wrong' }))).status).toBe(403);
      const guest = await (await POST(request({ room: 'lobby', name: 'Ana', passcode: '' }))).json();
      expect(guest.host).toBe(false);
    } finally {
      delete process.env.HOST_PASSCODE;
    }
  });

  test('without HOST_PASSCODE, or with a short one, nobody becomes a host', async () => {
    expect((await POST(request({ room: 'lobby', name: 'Ana', passcode: 'anything' }))).status).toBe(403);
    process.env.HOST_PASSCODE = 'short';
    try {
      expect(hostPasscode()).toBeNull();
      expect((await POST(request({ room: 'lobby', name: 'Ana', passcode: 'short' }))).status).toBe(403);
    } finally {
      delete process.env.HOST_PASSCODE;
    }
  });

  test('room and name are checked', async () => {
    expect(parse({ room: 'ab', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: '../admin', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: 'lobby', name: '' }).error).toBeTruthy();
    expect(parse({ room: 'lobby', name: 'x'.repeat(41) }).error).toBeTruthy();
    expect(parse({ room: 'lobby', name: 'a\nb' }).error).toBeTruthy();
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
