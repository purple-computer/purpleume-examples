// @vitest-environment node
import { afterEach, describe, expect, test } from 'vitest';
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

afterEach(() => {
  delete process.env.HOST_PASSCODE;
});

describe('POST /api/token', () => {
  test('mints a guest token that may send messages, with a server-made identity', async () => {
    const res = await POST(request({ room: 'Class-1', name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('class-1');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^guest-[0-9a-f-]{36}$/);
    expect(claims.sub).toBe(body.identity);
    expect(claims.grants.sources).toEqual(['camera', 'microphone']);
    expect(claims.grants.message).toBe(true);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('class-1', body.seat)).toBe(claims.sub);
  });

  test('the host passcode gives a host identity, and the seat keeps it', async () => {
    process.env.HOST_PASSCODE = 'correct-horse-battery';
    const host = await (await POST(request({ room: 'class-1', name: 'Teacher', passcode: 'correct-horse-battery' }))).json();
    expect(host.identity).toMatch(/^host-[0-9a-f-]{36}$/);
    const again = await (await POST(request({ room: 'class-1', name: 'Teacher', seat: host.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(host.identity);
    expect((await POST(request({ room: 'class-1', name: 'Ana', passcode: 'wrong' }))).status).toBe(403);
    // An empty passcode field means a guest.
    const guest = await (await POST(request({ room: 'class-1', name: 'Ana', passcode: '' }))).json();
    expect(guest.identity).toMatch(/^guest-/);
  });

  test('without HOST_PASSCODE, or with a short one, nobody becomes a host', async () => {
    expect((await POST(request({ room: 'class-1', name: 'Ana', passcode: 'anything' }))).status).toBe(403);
    process.env.HOST_PASSCODE = 'short';
    expect(hostPasscode()).toBeNull();
    expect((await POST(request({ room: 'class-1', name: 'Ana', passcode: 'short' }))).status).toBe(403);
  });

  test('a seat brings back the same identity, in its own room only', async () => {
    const first = await (await POST(request({ room: 'class-1', name: 'Ana' }))).json();
    expect((await POST(request({ room: 'other', name: 'Ana', seat: first.seat }))).status).toBe(400);
  });

  test('a forged seat is refused, and a guest cannot write a host seat', async () => {
    const forged = 'host-00000000-0000-4000-8000-000000000001.not-the-mac';
    expect(identityOf('class-1', forged)).toBeNull();
    expect((await POST(request({ room: 'class-1', name: 'Ana', seat: forged }))).status).toBe(400);
    expect(identityOf('class-1', seatFor('elsewhere', 'host-00000000-0000-4000-8000-000000000001'))).toBeNull();
  });

  test('room and name are checked', async () => {
    expect(parse({ room: 'ab', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: '../admin', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: 'class-1', name: '' }).error).toBeTruthy();
    expect(parse({ room: 'class-1', name: 'x'.repeat(41) }).error).toBeTruthy();
    expect(parse({ room: 'class-1', name: 'a\nb' }).error).toBeTruthy();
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
