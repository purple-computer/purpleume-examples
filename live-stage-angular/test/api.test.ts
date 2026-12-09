import { beforeEach, describe, expect, test } from 'vitest';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode for tests';
const lib = await import('../api/_lib.js');
const { MemoryStore } = await import('../api/_store.js');
const { POST: join } = await import('../api/join.js');
const { POST: token } = await import('../api/token.js');
const { POST: hand } = await import('../api/hand.js');
const { POST: me } = await import('../api/me.js');
const { POST: leaveStage } = await import('../api/leave-stage.js');
const { POST: signIn } = await import('../api/host/sign-in.js');
const { POST: stage } = await import('../api/host/stage.js');
const { POST: hostToken } = await import('../api/host/token.js');
const { POST: whip } = await import('../api/host/whip.js');
const { POST: bring } = await import('../api/host/bring.js');
const { POST: sendBack } = await import('../api/host/send-back.js');

let removed: { room: string; identity: string; ban?: boolean }[] = [];
beforeEach(() => {
  lib.setStore(new MemoryStore());
  removed = [];
  lib.setRest({
    participants: {
      remove: async (room: string, identity: string, params?: { ban?: boolean }) => {
        removed.push({ room, identity, ban: params?.ban });
      },
    },
  } as unknown as Parameters<typeof lib.setRest>[0]);
});

let n = 0;
function post(path: string, body?: unknown, cookie?: string, ip = `198.51.100.${++n % 250}`): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': ip };
  if (cookie) headers.cookie = `other=1; ${cookie}`;
  return new Request(`http://localhost${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0];
type Answer = { state: string; token: string; error?: string };

async function viewer(name = 'Ana') {
  const res = await join(post('/api/join', { name }));
  expect(res.status).toBe(200);
  const cookie = cookieOf(res);
  const id = cookie.split('=')[1];
  return { cookie, id, answer: (await res.json()) as Answer };
}
async function hostCookie() {
  const res = await signIn(post('/api/host/sign-in', { passcode: 'host passcode for tests' }));
  expect(res.status).toBe(204);
  expect(res.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Strict/);
  return cookieOf(res);
}

describe('viewers', () => {
  test('a viewer gets a cookie id and a view-only token for the room', async () => {
    const { id, answer } = await viewer('  Ana \u0000 ');
    expect(id).toMatch(/^v-[0-9a-f-]{36}$/);
    const { claims } = decodeToken(answer.token);
    expect(claims.room).toBe(lib.ROOM);
    expect(claims.sub).toBe(id);
    expect(claims.name).toBe('Ana');
    expect(claims.grants).toEqual({ publish: false, subscribe: true, sources: [], message: false });
    expect(claims.exp - claims.iat).toBe(600);
  });

  test('without the viewer cookie: no token, no hand', async () => {
    expect((await token(post('/api/token'))).status).toBe(404);
    expect((await hand(post('/api/hand', { raised: true }))).status).toBe(404);
    expect((await me(post('/api/me'))).status).toBe(404);
    expect((await token(post('/api/token', undefined, 'live-stage-viewer=v-forged'))).status).toBe(404);
  });

  test('raise hand, host brings on stage, the next token publishes with moderation; send back bans the stage identity', async () => {
    const v = await viewer();
    expect(((await (await hand(post('/api/hand', { raised: true }, v.cookie))).json()) as Answer).state).toBe('raised');
    const host = await hostCookie();
    const list = (await (await stage(post('/api/host/stage', undefined, host))).json()) as { hands: { id: string; name: string }[] };
    expect(list.hands).toEqual([{ id: v.id, name: 'Ana' }]);

    expect((await bring(post('/api/host/bring', { viewer: v.id }, host))).status).toBe(204);
    expect(((await (await me(post('/api/me', undefined, v.cookie))).json()) as Answer).state).toBe('stage');
    const onStage = (await (await token(post('/api/token', undefined, v.cookie))).json()) as Answer;
    const { claims } = decodeToken(onStage.token);
    expect(claims.sub).toMatch(new RegExp(`^${v.id}\\.stage-[0-9a-f]{8}$`));
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
    expect(claims.moderation).toBe(true);

    expect((await sendBack(post('/api/host/send-back', { viewer: v.id }, host))).status).toBe(204);
    expect(removed).toEqual([{ room: lib.ROOM, identity: claims.sub, ban: true }]);
    const back = (await (await token(post('/api/token', undefined, v.cookie))).json()) as Answer;
    expect(decodeToken(back.token).claims.sub).toBe(v.id);
    expect(back.state).toBe('audience');
  });

  test('a guest can leave the stage', async () => {
    const v = await viewer();
    await hand(post('/api/hand', { raised: true }, v.cookie));
    await bring(post('/api/host/bring', { viewer: v.id }, await hostCookie()));
    expect((await leaveStage(post('/api/leave-stage', undefined, v.cookie))).status).toBe(204);
    expect(removed).toHaveLength(1);
    expect(((await (await me(post('/api/me', undefined, v.cookie))).json()) as Answer).state).toBe('audience');
  });

  test('a lowered hand cannot be brought on stage', async () => {
    const v = await viewer();
    const res = await bring(post('/api/host/bring', { viewer: v.id }, await hostCookie()));
    expect(res.status).toBe(409);
    expect(((await res.json()) as Answer).error).toBe('that hand is no longer up');
  });
});

describe('the host', () => {
  test('the host routes need the host cookie; a viewer cookie or a forged one is not enough', async () => {
    const v = await viewer();
    for (const route of [stage, hostToken, whip, bring, sendBack]) {
      expect((await route(post('/api/x', { viewer: v.id }))).status).toBe(401);
      expect((await route(post('/api/x', { viewer: v.id }, v.cookie))).status).toBe(401);
      expect((await route(post('/api/x', { viewer: v.id }, `live-stage-host=99999999999.forged`))).status).toBe(401);
    }
  });

  test('a wrong passcode is refused, and 10 attempts per IP address in 10 minutes', async () => {
    const ip = '203.0.113.50';
    for (let i = 0; i < 10; i++) expect((await signIn(post('/api/host/sign-in', { passcode: 'wrong' }, undefined, ip))).status).toBe(401);
    expect((await signIn(post('/api/host/sign-in', { passcode: 'host passcode for tests' }, undefined, ip))).status).toBe(429);
  });

  test("the host's token publishes with moderation; the OBS token lasts the broadcast and subscribes to nothing", async () => {
    const host = await hostCookie();
    const browser = decodeToken(((await (await hostToken(post('/api/host/token', undefined, host))).json()) as Answer).token).claims;
    expect(browser.sub).toBe('host');
    expect(browser.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
    expect(browser.moderation).toBe(true);
    const obs = (await (await whip(post('/api/host/whip', undefined, host))).json()) as { server: string; token: string; hours: number };
    expect(obs.server).toBe('https://global.rtc.purpleume.com/whip');
    const claims = decodeToken(obs.token).claims;
    expect(claims.sub).toBe('studio');
    expect(claims.exp - claims.iat).toBe(obs.hours * 3600);
    expect(claims.grants?.subscribe).toBe(false);
  });

  test('a short HOST_PASSCODE is a setting error, not an open door', async () => {
    process.env.HOST_PASSCODE = 'short';
    try {
      const res = await signIn(post('/api/host/sign-in', { passcode: 'short' }));
      expect(res.status).toBe(500);
      expect(((await res.json()) as Answer).error).toMatch(/HOST_PASSCODE/);
    } finally {
      process.env.HOST_PASSCODE = 'host passcode for tests';
    }
  });
});

test('loopback addresses are not used for limits: everyone on your computer shares them', () => {
  for (const ip of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) expect(lib.isLoopback(ip)).toBe(true);
  for (const ip of ['', '10.0.0.1', '203.0.113.7', '2001:db8::1', '::ffff:203.0.113.7', '1127.0.0.1']) expect(lib.isLoopback(ip)).toBe(false);
});
