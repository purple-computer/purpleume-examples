// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { POST, parse } = await import('../api/token.js');
const { identityOf, seatFor, allow, LIMIT } = await import('../api/_lib.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

describe('POST /api/token', () => {
  test('mints a 720p token for camera and microphone, with a server-made identity', async () => {
    const res = await POST(request({ room: 'Standup', name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('standup');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^user-[0-9a-f-]{36}$/);
    expect(claims.sub).toBe(body.identity);
    expect(claims.grants.sources).toEqual(['camera', 'microphone']);
    expect(claims.grants.message).toBe(false);
    expect(claims.maxResolution).toBe('720p');
    expect(body.maxResolution).toBe('720p');
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('standup', body.seat)).toBe(claims.sub);
  });

  test('a seat brings back the same identity, in its own room only', async () => {
    const first = await (await POST(request({ room: 'standup', name: 'Ana' }))).json();
    const again = await (await POST(request({ room: 'standup', name: 'Ana', seat: first.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect((await POST(request({ room: 'other', name: 'Ana', seat: first.seat }))).status).toBe(400);
  });

  test('a forged seat is refused', async () => {
    const forged = 'user-00000000-0000-4000-8000-000000000001.not-the-mac';
    expect(identityOf('standup', forged)).toBeNull();
    expect((await POST(request({ room: 'standup', name: 'Ana', seat: forged }))).status).toBe(400);
    expect(identityOf('standup', seatFor('elsewhere', 'user-00000000-0000-4000-8000-000000000001'))).toBeNull();
  });

  test('room and name are checked', async () => {
    expect(parse({ room: 'ab', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: '../admin', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: 'standup', name: '' }).error).toBeTruthy();
    expect(parse({ room: 'standup', name: 'x'.repeat(41) }).error).toBeTruthy();
    expect(parse({ room: 'standup', name: 'a\nb' }).error).toBeTruthy();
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
