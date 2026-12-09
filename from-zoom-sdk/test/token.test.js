// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode 42';
const { POST, parse, zoomPayloadFor } = await import('../api/token.js');
const { identityOf, seatFor, allow, LIMIT, passcodeOk } = await import('../api/_lib.js');
const { roomForTopic } = await import('../api/_zoom.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

describe('POST /api/token', () => {
  test('a participant: the translated payload, no signature and no SDK key', async () => {
    const res = await POST(request({ topic: 'weekly-review', name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.signature).toBeUndefined();
    expect(body.host).toBe(false);
    expect(body.room).toBe('weekly-review');
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('weekly-review');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^user-[0-9a-f-]{36}$/);
    expect(claims.metadata).toBe('{"role":"participant"}');
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('weekly-review', body.seat)).toBe(claims.sub);
    expect(JSON.stringify(body)).not.toContain('ZOOM_SDK_KEY');
  });

  test('a topic with spaces joins the hashed room, the same for everyone', async () => {
    const a = await (await POST(request({ topic: 'Weekly review', name: 'Ana' }))).json();
    const b = await (await POST(request({ topic: ' Weekly review ', name: 'Ben' }))).json();
    expect(a.room).toBe(roomForTopic('Weekly review'));
    expect(decodeToken(b.token).claims.room).toBe(a.room);
    vi.restoreAllMocks();
  });

  test('the host passcode makes the host (role_type 1); a wrong one is refused', async () => {
    const body = await (await POST(request({ topic: 'weekly-review', name: 'Hana', passcode: 'host passcode 42' }))).json();
    expect(body.host).toBe(true);
    const { claims } = decodeToken(body.token);
    expect(claims.sub).toMatch(/^host-/);
    expect(claims.metadata).toBe('{"role":"host"}');
    expect(zoomPayloadFor('t', claims.sub, true).role_type).toBe(1);
    expect((await POST(request({ topic: 'weekly-review', name: 'Hana', passcode: 'guess' }))).status).toBe(403);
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

  test('a seat brings back the same identity and role, in its own session only', async () => {
    const host = await (await POST(request({ topic: 'weekly-review', name: 'Hana', passcode: 'host passcode 42' }))).json();
    const again = await (await POST(request({ topic: 'weekly-review', name: 'Hana', seat: host.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(host.identity);
    expect(again.host).toBe(true);
    expect((await POST(request({ topic: 'other', name: 'Hana', seat: host.seat }))).status).toBe(400);
  });

  test('a forged seat is refused', async () => {
    const forged = 'host-00000000-0000-4000-8000-000000000001.not-the-mac';
    expect(identityOf('weekly-review', forged)).toBeNull();
    expect((await POST(request({ topic: 'weekly-review', name: 'Ana', seat: forged }))).status).toBe(400);
    expect(identityOf('weekly-review', seatFor('elsewhere', 'host-00000000-0000-4000-8000-000000000001'))).toBeNull();
  });

  test('topic and name are checked', async () => {
    expect(parse({ topic: '', name: 'x' }).error).toBeTruthy();
    expect(parse({ topic: 'x'.repeat(201), name: 'x' }).error).toBeTruthy();
    expect(parse({ topic: 'a\nb', name: 'x' }).error).toBeTruthy();
    expect(parse({ topic: 'weekly', name: '' }).error).toBeTruthy();
    expect(parse({ topic: 'weekly', name: 'x'.repeat(41) }).error).toBeTruthy();
    expect(parse(null).error).toBeTruthy();
    expect((await POST(request({ topic: '', name: 'Ana' }))).status).toBe(400);
  });

  test('without the secret it answers 500', async () => {
    vi.resetModules();
    const saved = process.env.PURPLEUME_API_SECRET;
    delete process.env.PURPLEUME_API_SECRET;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const fresh = await import('../api/token.js');
      expect((await fresh.POST(request({ topic: 'weekly', name: 'Ana' }))).status).toBe(500);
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
