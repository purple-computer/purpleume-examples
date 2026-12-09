// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const { POST, parse, attendeeFor } = await import('../api/token.js');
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
  test('one token in place of the Meeting and Attendee objects', async () => {
    const res = await POST(request({ meeting: 'Weekly-Review', name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['identity', 'seat', 'token']);
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('weekly-review');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^user-[0-9a-f-]{36}$/);
    expect(claims.sub).toBe(body.identity);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['microphone', 'camera', 'screen'], message: true });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('weekly-review', body.seat)).toBe(claims.sub);
  });

  test('a viewer gets Receive-only capabilities, translated to publish: false', async () => {
    const body = await (await POST(request({ meeting: 'weekly-review', name: 'Vic', viewer: true }))).json();
    const { claims } = decodeToken(body.token);
    expect(claims.sub).toMatch(/^viewer-/);
    expect(claims.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
    expect(attendeeFor('m', true).capabilities).toEqual({ Audio: 'Receive', Video: 'Receive', Content: 'Receive' });
  });

  test('a seat brings back the same identity, in its own meeting and kind only', async () => {
    const first = await (await POST(request({ meeting: 'weekly-review', name: 'Ana' }))).json();
    const again = await (await POST(request({ meeting: 'weekly-review', name: 'Ana', seat: first.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect((await POST(request({ meeting: 'other', name: 'Ana', seat: first.seat }))).status).toBe(400);
    // A viewer's seat does not turn into a sender's.
    const viewer = await (await POST(request({ meeting: 'weekly-review', name: 'Vic', viewer: true }))).json();
    expect((await POST(request({ meeting: 'weekly-review', name: 'Vic', seat: viewer.seat }))).status).toBe(400);
  });

  test('a forged seat is refused', async () => {
    const forged = 'user-00000000-0000-4000-8000-000000000001.not-the-mac';
    expect(identityOf('weekly-review', forged)).toBeNull();
    expect((await POST(request({ meeting: 'weekly-review', name: 'Ana', seat: forged }))).status).toBe(400);
    expect(identityOf('weekly-review', seatFor('elsewhere', 'user-00000000-0000-4000-8000-000000000001'))).toBeNull();
  });

  test('meeting and name are checked', async () => {
    expect(parse({ meeting: 'ab', name: 'x' }).error).toBeTruthy();
    expect(parse({ meeting: '../admin', name: 'x' }).error).toBeTruthy();
    expect(parse({ meeting: 'weekly', name: '' }).error).toBeTruthy();
    expect(parse({ meeting: 'weekly', name: 'x'.repeat(41) }).error).toBeTruthy();
    expect(parse({ meeting: 'weekly', name: 'a\nb' }).error).toBeTruthy();
    expect(parse(null).error).toBeTruthy();
    expect((await POST(request({ meeting: 'x', name: 'Ana' }))).status).toBe(400);
  });

  test('without the secret it answers 500', async () => {
    vi.resetModules();
    const saved = process.env.PURPLEUME_API_SECRET;
    delete process.env.PURPLEUME_API_SECRET;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const fresh = await import('../api/token.js');
      expect((await fresh.POST(request({ meeting: 'weekly', name: 'Ana' }))).status).toBe(500);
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
