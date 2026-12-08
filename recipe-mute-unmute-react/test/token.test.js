// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'open-sesame';
const { POST, parse } = await import('../api/token.js');
const { readSeat, seatFor, allow, LIMIT } = await import('../api/_lib.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

describe('POST /api/token', () => {
  test('a guest gets camera and microphone, a server-made identity and a guest seat', async () => {
    const res = await POST(request({ room: 'Standup', name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('standup');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^user-[0-9a-f-]{36}$/);
    expect(claims.grants.sources).toEqual(['camera', 'microphone']);
    expect(claims.grants.message).toBe(false);
    expect(JSON.parse(claims.metadata)).toEqual({ role: 'guest' });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(body.role).toBe('guest');
    expect(readSeat('standup', body.seat)).toEqual({ identity: claims.sub, role: 'guest' });
  });

  test('the right passcode makes a host; a wrong one is refused', async () => {
    const host = await (await POST(request({ room: 'standup', name: 'Bo', passcode: 'open-sesame' }))).json();
    expect(host.role).toBe('host');
    expect(readSeat('standup', host.seat)?.role).toBe('host');

    const wrong = await POST(request({ room: 'standup', name: 'Bo', passcode: 'guess' }));
    expect(wrong.status).toBe(403);
  });

  test('a seat brings back the same identity and role, in its own room only', async () => {
    const first = await (await POST(request({ room: 'standup', name: 'Bo', passcode: 'open-sesame' }))).json();
    const again = await (await POST(request({ room: 'standup', name: 'Bo', seat: first.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect(again.role).toBe('host');
    expect((await POST(request({ room: 'other', name: 'Bo', seat: first.seat }))).status).toBe(400);
  });

  test('a guest cannot turn their seat into a host seat', async () => {
    const guest = await (await POST(request({ room: 'standup', name: 'Cy' }))).json();
    const forged = guest.seat.replace('.guest.', '.host.');
    expect(readSeat('standup', forged)).toBeNull();
    expect((await POST(request({ room: 'standup', name: 'Cy', seat: forged }))).status).toBe(400);
    // A real seat of another room does not work here either.
    expect(readSeat('standup', seatFor('elsewhere', guest.identity, 'host'))).toBeNull();
  });

  test('room and name are checked', () => {
    expect(parse({ room: 'ab', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: '../admin', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: 'standup', name: '' }).error).toBeTruthy();
    expect(parse({ room: 'standup', name: 'x'.repeat(41) }).error).toBeTruthy();
    expect(parse({ room: 'standup', name: 'a\nb' }).error).toBeTruthy();
    expect(parse(null).error).toBeTruthy();
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });
});
