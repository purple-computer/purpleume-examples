import { beforeEach, describe, expect, test } from 'vitest';

import { ApiError, decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.TEACHER_PASSCODE = 'teacher passcode';
const lib = await import('../api/_lib.js');
const { MemoryStore } = await import('../api/_store.js');
const { POST: teacher } = await import('../api/teacher.js');
const { POST: join } = await import('../api/join.js');
const { POST: token } = await import('../api/token.js');
const { GET: me } = await import('../api/me.js');
const { POST: speak } = await import('../api/speak.js');
const { POST: end } = await import('../api/end.js');

// A stand-in for the REST client: records the calls.
type Call = [string, ...unknown[]];
let calls: Call[] = [];
let absent = false;
const notFound = () => new ApiError({ status: 404, code: 'not_found', message: 'not here' } as never);
const fake = {
  participants: {
    mute: async (...args: unknown[]) => {
      calls.push(['mute', ...args]);
      if (absent) throw notFound();
    },
  },
  rooms: {
    sendMessage: async (...args: unknown[]) => {
      calls.push(['sendMessage', ...args]);
      if (absent) throw notFound();
    },
    close: async (...args: unknown[]) => void calls.push(['close', ...args]),
  },
} as unknown as Parameters<typeof lib.setPurpleume>[0];

beforeEach(() => {
  lib.setStore(new MemoryStore());
  lib.setPurpleume(fake);
  calls = [];
  absent = false;
});

function req(path: string, body?: unknown, cookie?: string, method = 'POST'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.1' };
  if (cookie) headers.cookie = cookie;
  return new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0];

async function startClass() {
  const res = await teacher(req('/api/teacher', { passcode: 'teacher passcode' }));
  expect(res.status).toBe(200);
  expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/);
  return { code: ((await res.json()) as { code: string }).code, cookie: cookieOf(res) };
}
async function joinAs(code: string, name: string) {
  const res = await join(req('/api/join', { code: code.toLowerCase(), name }));
  expect(res.status).toBe(200);
  return cookieOf(res);
}
async function claimsOf(cookie: string) {
  const res = await token(req('/api/token', undefined, cookie));
  expect(res.status).toBe(200);
  return decodeToken(((await res.json()) as { token: string }).token).claims;
}

describe('starting a class and joining', () => {
  test('only the teacher passcode starts a class', async () => {
    expect((await teacher(req('/api/teacher', { passcode: 'wrong' }))).status).toBe(401);
    const { code } = await startClass();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  test('a short passcode in the environment is a setting error, not an open door', async () => {
    process.env.TEACHER_PASSCODE = 'short';
    try {
      const res = await teacher(req('/api/teacher', { passcode: 'short' }));
      expect(res.status).toBe(500);
      expect(((await res.json()) as { error: string }).error).toMatch(/TEACHER_PASSCODE/);
    } finally {
      process.env.TEACHER_PASSCODE = 'teacher passcode';
    }
  });

  test('the teacher passcode allows 10 tries in 10 minutes', async () => {
    for (let i = 0; i < 10; i++) expect((await teacher(req('/api/teacher', { passcode: 'wrong' }))).status).toBe(401);
    expect((await teacher(req('/api/teacher', { passcode: 'teacher passcode' }))).status).toBe(429);
  });

  test('a student needs a name and a live class code', async () => {
    const { code } = await startClass();
    expect((await join(req('/api/join', { code, name: ' ' }))).status).toBe(400);
    expect((await join(req('/api/join', { code: 'ZZZZZZ', name: 'Ana' }))).status).toBe(404);
    const cookie = await joinAs(code, 'Ana');
    const res = await me(req('/api/me', undefined, cookie, 'GET'));
    expect(await res.json()).toEqual({ role: 'student', code, name: 'Ana', allowed: false });
  });
});

describe('tokens', () => {
  test("the teacher's token: camera, microphone and screen, with moderation", async () => {
    const { cookie } = await startClass();
    const claims = await claimsOf(cookie);
    expect(claims.room).toMatch(/^class-[0-9a-f-]{36}$/);
    expect(claims.sub).toBe('teacher');
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
    expect(claims.moderation).toBe(true);
    expect(claims.exp - claims.iat).toBe(600);
  });

  test("a student's token publishes nothing until the teacher allows it", async () => {
    const { code, cookie: teacherCookie } = await startClass();
    const ana = await joinAs(code, 'Ana');
    const before = await claimsOf(ana);
    expect(before.sub).toMatch(/^s-[0-9a-f-]{36}$/);
    expect(before.name).toBe('Ana');
    expect(before.room).toBe((await claimsOf(teacherCookie)).room);
    expect(before.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });

    const res = await speak(req('/api/speak', { identity: before.sub, allowed: true }, teacherCookie));
    expect(await res.json()).toEqual({ allowed: true, delivered: true });
    expect((await claimsOf(ana)).grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
  });

  test('no cookie, no token', async () => {
    expect((await token(req('/api/token'))).status).toBe(404);
  });
});

describe('speaking and ending', () => {
  test('stop speaking mutes the student from the server and tells their page', async () => {
    const { code, cookie } = await startClass();
    const ana = await joinAs(code, 'Ana');
    const { sub, room } = await claimsOf(ana);
    await speak(req('/api/speak', { identity: sub, allowed: false }, cookie));
    expect(calls).toEqual([
      ['mute', room, sub, { muted: true, sources: ['camera', 'microphone'] }],
      ['sendMessage', room, { topic: 'speak', payload: '{"allowed":false}', to: [sub] }],
    ]);
  });

  test('a student who is not connected right now: delivered is false', async () => {
    const { code, cookie } = await startClass();
    const { sub } = await claimsOf(await joinAs(code, 'Ana'));
    absent = true;
    expect(await (await speak(req('/api/speak', { identity: sub, allowed: true }, cookie))).json()).toEqual({ allowed: true, delivered: false });
  });

  test('only the teacher, and only for students of this class', async () => {
    const { code, cookie } = await startClass();
    const ana = await joinAs(code, 'Ana');
    const { sub } = await claimsOf(ana);
    expect((await speak(req('/api/speak', { identity: sub, allowed: true }, ana))).status).toBe(403);
    expect((await speak(req('/api/speak', { identity: 's-other', allowed: true }, cookie))).status).toBe(404);
    expect((await end(req('/api/end', undefined, ana))).status).toBe(403);
  });

  test('end class forgets the code first, then closes the room', async () => {
    const { code, cookie } = await startClass();
    const ana = await joinAs(code, 'Ana');
    const { room } = await claimsOf(cookie);
    expect((await end(req('/api/end', undefined, cookie))).status).toBe(204);
    expect(calls).toEqual([['close', room]]);
    expect((await token(req('/api/token', undefined, ana))).status).toBe(410);
    expect((await join(req('/api/join', { code, name: 'Bo' }))).status).toBe(404);
    expect(await (await me(req('/api/me', undefined, ana, 'GET'))).json()).toEqual({ role: null, ended: true });
  });
});
