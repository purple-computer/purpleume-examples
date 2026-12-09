// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode for tests';
const { POST, parse } = await import('../api/token.js');
const { identityOf, seatFor, allow, LIMIT, passcodeMatches } = await import('../api/_lib.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}
const call = async (body) => {
  const res = await POST(request(body));
  return { status: res.status, body: await res.json() };
};

describe('POST /api/token', () => {
  test('audience: anyone, publish false, the role in the metadata', async () => {
    const { status, body } = await call({ channel: 'Friday Live', name: 'Ken', role: 'audience' });
    expect(status).toBe(200);
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('Friday_20Live');
    expect(claims.sub).toMatch(/^uid-\d+$/);
    expect(claims.sub).toBe(body.identity);
    expect(claims.grants).toEqual({ publish: false, subscribe: true, message: false });
    expect(JSON.parse(claims.metadata)).toEqual({ role: 'audience' });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
  });

  test('host: only with the passcode', async () => {
    expect((await call({ channel: 'live', name: 'Hana', role: 'host' })).status).toBe(403);
    expect((await call({ channel: 'live', name: 'Hana', role: 'host', passcode: 'nope' })).status).toBe(403);
    const { status, body } = await call({ channel: 'live', name: 'Hana', role: 'host', passcode: process.env.HOST_PASSCODE });
    expect(status).toBe(200);
    expect(decodeToken(body.token).claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  });

  test('a role change keeps the uid (the seat), in its own channel only', async () => {
    const first = (await call({ channel: 'live', name: 'Ken', role: 'audience' })).body;
    const host = (await call({ channel: 'live', name: 'Ken', role: 'host', passcode: process.env.HOST_PASSCODE, seat: first.seat })).body;
    expect(decodeToken(host.token).claims.sub).toBe(first.identity);
    expect(decodeToken(host.token).claims.grants.publish).toBe(true);
    expect((await call({ channel: 'other', name: 'Ken', role: 'audience', seat: first.seat })).status).toBe(400);
    expect((await call({ channel: 'live', name: 'Ken', role: 'audience', seat: 'uid-1.forged' })).status).toBe(400);
    expect(identityOf('live', seatFor('elsewhere', 'uid-1'))).toBeNull();
  });

  test('channel, name and role are checked', () => {
    expect(parse({ channel: '', name: 'x', role: 'audience' }).error).toBeTruthy();
    expect(parse({ channel: 'x'.repeat(65), name: 'x', role: 'audience' }).error).toBeTruthy();
    expect(parse({ channel: 'live', name: '', role: 'audience' }).error).toBeTruthy();
    expect(parse({ channel: 'live', name: 'a\nb', role: 'audience' }).error).toBeTruthy();
    expect(parse({ channel: 'live', name: 'x', role: 'admin' }).error).toBeTruthy();
    expect(parse(null).error).toBeTruthy();
  });

  test('without HOST_PASSCODE nobody can host', async () => {
    const saved = process.env.HOST_PASSCODE;
    delete process.env.HOST_PASSCODE;
    try {
      expect((await call({ channel: 'live', name: 'Hana', role: 'host', passcode: '' })).status).toBe(403);
      expect(passcodeMatches('', undefined)).toBe(false);
    } finally {
      process.env.HOST_PASSCODE = saved;
    }
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });

  test('without the secret it answers 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const saved = process.env.PURPLEUME_API_SECRET;
    delete process.env.PURPLEUME_API_SECRET;
    try {
      // The signer is cached after the first call, so check the message path with a fresh module.
      vi.resetModules();
      const fresh = await import('../api/token.js');
      expect((await fresh.POST(request({ channel: 'live', name: 'x', role: 'audience' }))).status).toBe(500);
    } finally {
      process.env.PURPLEUME_API_SECRET = saved;
    }
  });
});
