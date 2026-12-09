// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.DEMO_PASSCODE = 'demo passcode 2026';
const { POST, SENDER_GRANTS, VIEWER_GRANTS, CLIP_GRANTS, WHIP_URL } = await import('../api/token.js');
const { identityOf, allow, LIMIT, passcodeOk } = await import('../api/_lib.js');

const PASS = 'demo passcode 2026';
let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

describe('POST /api/token', () => {
  test('two tokens: the sender sends its camera with moderation on, the viewer only receives', async () => {
    const res = await POST(request({ room: 'Demo-1', passcode: PASS }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.room).toBe('demo-1');

    const sender = decodeToken(body.sender.token).claims;
    expect(sender.room).toBe('demo-1');
    expect(sender.sub).toMatch(/^sender-[0-9a-f-]{36}$/);
    expect(sender.grants).toEqual({ publish: true, subscribe: false, sources: ['camera'], message: false });
    expect(sender.grants).toEqual(SENDER_GRANTS);
    expect(sender.moderation).toBe(true);
    expect(sender.exp - sender.iat).toBeLessThanOrEqual(600);
    expect(identityOf('demo-1', body.sender.seat)).toBe(sender.sub);

    const viewer = decodeToken(body.viewer.token).claims;
    expect(viewer.sub).toMatch(/^viewer-/);
    expect(viewer.grants).toEqual({ publish: false, subscribe: true, sources: [], message: false });
    expect(viewer.grants).toEqual(VIEWER_GRANTS);
    expect(viewer.moderation).toBeUndefined();
    expect(identityOf('demo-1', body.viewer.seat)).toBe(viewer.sub);
  });

  test('the clip token sends camera and microphone with moderation on, for WHIP', async () => {
    const body = await (await POST(request({ room: 'demo-1', passcode: PASS, clip: true }))).json();
    expect(body.whipUrl).toBe(WHIP_URL);
    const { claims } = decodeToken(body.token);
    expect(claims.sub).toMatch(/^clip-/);
    expect(claims.grants).toEqual(CLIP_GRANTS);
    expect(claims.grants.subscribe).toBe(false);
    expect(claims.moderation).toBe(true);
  });

  test('a seat brings back the same identity and role, in its own room only', async () => {
    const first = await (await POST(request({ room: 'demo-1', passcode: PASS }))).json();
    const again = await (await POST(request({ room: 'demo-1', passcode: PASS, seat: first.viewer.seat }))).json();
    const { claims } = decodeToken(again.token);
    expect(claims.sub).toBe(first.viewer.identity);
    expect(claims.grants).toEqual(VIEWER_GRANTS);
    expect((await POST(request({ room: 'demo-2', passcode: PASS, seat: first.viewer.seat }))).status).toBe(400);
    expect((await POST(request({ room: 'demo-1', passcode: PASS, seat: `${first.viewer.identity}.forged` }))).status).toBe(400);
  });

  test('every request needs the passcode', async () => {
    expect((await POST(request({ room: 'demo-1' }))).status).toBe(403);
    expect((await POST(request({ room: 'demo-1', passcode: 'guess' }))).status).toBe(403);
    const first = await (await POST(request({ room: 'demo-1', passcode: PASS }))).json();
    expect((await POST(request({ room: 'demo-1', seat: first.sender.seat }))).status).toBe(403);
  });

  test('without DEMO_PASSCODE (or a short one) nothing is allowed', () => {
    const saved = process.env.DEMO_PASSCODE;
    try {
      delete process.env.DEMO_PASSCODE;
      expect(passcodeOk('')).toBe(false);
      process.env.DEMO_PASSCODE = 'short';
      expect(passcodeOk('short')).toBe(false);
    } finally {
      process.env.DEMO_PASSCODE = saved;
    }
  });

  test('the room is checked', async () => {
    for (const room of ['', 'a', 'has space', 'x'.repeat(65), 42]) {
      expect((await POST(request({ room, passcode: PASS }))).status).toBe(400);
    }
  });

  test('without the secret it answers 500', async () => {
    const saved = process.env.PURPLEUME_API_SECRET;
    try {
      delete process.env.PURPLEUME_API_SECRET;
      expect((await POST(request({ room: 'demo-1', passcode: PASS }))).status).toBe(500);
    } finally {
      process.env.PURPLEUME_API_SECRET = saved;
    }
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const ip = '203.0.113.9';
    for (let i = 0; i < LIMIT; i++) expect(allow(ip, 0)).toBe(true);
    expect(allow(ip, 0)).toBe(false);
    expect(allow(ip, 60_001)).toBe(true);
  });
});
