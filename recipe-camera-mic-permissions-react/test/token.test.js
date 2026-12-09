// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { POST, parse, grantsFor } = await import('../api/token.js');
const { identityOf, seatFor, allow, LIMIT } = await import('../api/_lib.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}
const both = { camera: true, microphone: true };

describe('POST /api/token', () => {
  test('camera and microphone: both sources, a server-made identity, no messages', async () => {
    const res = await POST(request({ room: 'Standup', name: 'Ana', ...both }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('standup');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^user-[0-9a-f-]{36}$/);
    expect(claims.sub).toBe(body.identity);
    expect(claims.grants).toMatchObject({ publish: true, subscribe: true, message: false });
    expect(claims.grants.sources).toEqual(['camera', 'microphone']);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('standup', body.seat)).toBe(claims.sub);
  });

  test('the camera refused: a token for the microphone only', async () => {
    const body = await (await POST(request({ room: 'standup', name: 'Ana', camera: false, microphone: true }))).json();
    expect(decodeToken(body.token).claims.grants.sources).toEqual(['microphone']);
  });

  test('neither device: a token to watch and listen', async () => {
    const body = await (await POST(request({ room: 'standup', name: 'Ana', camera: false, microphone: false }))).json();
    const { grants } = decodeToken(body.token).claims;
    expect(grants.publish).toBe(false);
    expect(grants.subscribe).toBe(true);
  });

  test('grantsFor writes every source out', () => {
    expect(grantsFor({ camera: true, microphone: false }).sources).toEqual(['camera']);
    expect(grantsFor({ camera: false, microphone: false }).sources).toBeUndefined();
  });

  test('a seat brings back the same identity, in its own room only', async () => {
    const first = await (await POST(request({ room: 'standup', name: 'Ana', ...both }))).json();
    const again = await (await POST(request({ room: 'standup', name: 'Ana', ...both, seat: first.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect((await POST(request({ room: 'other', name: 'Ana', ...both, seat: first.seat }))).status).toBe(400);
    const forged = 'user-00000000-0000-4000-8000-000000000001.not-the-mac';
    expect((await POST(request({ room: 'standup', name: 'Ana', ...both, seat: forged }))).status).toBe(400);
    expect(identityOf('standup', seatFor('elsewhere', 'user-00000000-0000-4000-8000-000000000001'))).toBeNull();
  });

  test('room, name and the device flags are checked', async () => {
    expect(parse({ room: 'ab', name: 'x', ...both }).error).toBeTruthy();
    expect(parse({ room: '../admin', name: 'x', ...both }).error).toBeTruthy();
    expect(parse({ room: 'standup', name: '', ...both }).error).toBeTruthy();
    expect(parse({ room: 'standup', name: 'a\nb', ...both }).error).toBeTruthy();
    expect(parse({ room: 'standup', name: 'Ana' }).error).toMatch(/camera/);
    expect(parse({ room: 'standup', name: 'Ana', camera: 'yes', microphone: true }).error).toBeTruthy();
    expect(parse(null).error).toBeTruthy();
    expect((await POST(request({ room: 'x', name: 'Ana', ...both }))).status).toBe(400);
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });
});
