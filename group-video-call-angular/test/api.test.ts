import { describe, expect, test } from 'vitest';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode for tests';
const { COOKIE, newMeetingId, roomOf, seal } = await import('../api/_lib.js');
const { POST: create } = await import('../api/meetings.js');
const { POST: join } = await import('../api/meetings/[id]/join.js');
const { POST: token, TTL } = await import('../api/meetings/[id]/token.js');

function post(path: string, body?: unknown, cookie?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = `other=1; ${cookie}`;
  return new Request(`http://localhost${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function cookieFor(id: string, name: string): Promise<string> {
  const res = await join(post(`/api/meetings/${id}/join`, { name }));
  expect(res.status).toBe(204);
  const header = res.headers.get('set-cookie')!;
  expect(header).toMatch(/HttpOnly/);
  return header.split(';')[0];
}

describe('meeting ids', () => {
  test('an id made by the server names a room; a changed or made-up one does not', () => {
    const id = newMeetingId();
    expect(roomOf(id)).toMatch(/^meet-[a-z0-9]{10}$/);
    expect(roomOf(newMeetingId())).not.toBe(roomOf(id));
    const [random, tag] = id.split('-');
    const other = random.slice(0, 9) + (random[9] === 'a' ? 'b' : 'a');
    expect(roomOf(`${other}-${tag}`)).toBeNull();
    for (const bad of ['', 'meet', `${random}-000000000000`, random, 42, null]) expect(roomOf(bad)).toBeNull();
  });
});

describe('POST /api/meetings', () => {
  test('only the host passcode creates a meeting', async () => {
    expect((await create(post('/api/meetings', { passcode: 'wrong' }))).status).toBe(403);
    expect((await create(post('/api/meetings', {}))).status).toBe(403);
    const res = await create(post('/api/meetings', { passcode: 'host passcode for tests' }));
    expect(res.status).toBe(200);
    const { id, path } = (await res.json()) as { id: string; path: string };
    expect(path).toBe(`/m/${id}`);
    expect(roomOf(id)).not.toBeNull();
  });

  test('a short host passcode in the environment is a setting error, not an open door', async () => {
    process.env.HOST_PASSCODE = 'short';
    try {
      const res = await create(post('/api/meetings', { passcode: 'short' }));
      expect(res.status).toBe(500);
      expect(((await res.json()) as { error: string }).error).toMatch(/HOST_PASSCODE/);
    } finally {
      process.env.HOST_PASSCODE = 'host passcode for tests';
    }
  });
});

describe('join and token', () => {
  test('joining with a name gives a token for the meeting room, with a server-made identity', async () => {
    const id = newMeetingId();
    const cookie = await cookieFor(id, '  Ana\u0000 ');
    const res = await token(post(`/api/meetings/${id}/token`, undefined, cookie));
    expect(res.status).toBe(200);
    const { claims } = decodeToken(((await res.json()) as { token: string }).token);
    expect(claims.room).toBe(roomOf(id));
    expect(claims.sub).toMatch(/^u-[0-9a-f-]{36}$/);
    expect(claims.name).toBe('Ana');
    expect(claims.exp - claims.iat).toBe(TTL);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false });
  });

  test('no name, a made-up meeting, no cookie, a forged cookie or a cookie of another meeting: no token', async () => {
    const id = newMeetingId();
    expect((await join(post(`/api/meetings/${id}/join`, { name: '   ' }))).status).toBe(400);
    expect((await join(post('/api/meetings/x/join', { name: 'Ana' }))).status).toBe(404);
    expect((await token(post(`/api/meetings/${id}/token`))).status).toBe(401);

    const other = newMeetingId();
    const cookie = await cookieFor(other, 'Bo');
    expect((await token(post(`/api/meetings/${id}/token`, undefined, cookie))).status).toBe(403);
    expect((await token(post(`/api/meetings/${id}/token`, undefined, `${cookie.split('.')[0]}.forged`))).status).toBe(401);

    // A cookie the browser could write itself, without this server's MAC.
    const fake = Buffer.from(JSON.stringify({ meeting: id, identity: 'u-1', name: 'x', exp: 9e9 })).toString('base64url');
    expect((await token(post(`/api/meetings/${id}/token`, undefined, `${COOKIE}=${fake}.x`))).status).toBe(401);
    expect((await token(post('/api/meetings/nope/token', undefined, `${COOKIE}=${seal({ meeting: id, identity: 'u-1', name: 'x' })}`))).status).toBe(404);
  });

  test('an expired cookie gets no token', async () => {
    const id = newMeetingId();
    const old = seal({ meeting: id, identity: 'u-1', name: 'x' }, Date.now() - 13 * 3600_000);
    expect((await token(post(`/api/meetings/${id}/token`, undefined, `${COOKIE}=${old}`))).status).toBe(401);
  });

  test('without the secret the routes answer 500 and say what to set', async () => {
    const saved = process.env.PURPLEUME_API_SECRET;
    delete process.env.PURPLEUME_API_SECRET;
    try {
      const res = await create(post('/api/meetings', { passcode: 'host passcode for tests' }));
      expect(res.status).toBe(500);
      expect(((await res.json()) as { error: string }).error).toMatch(/PURPLEUME_API_SECRET/);
    } finally {
      process.env.PURPLEUME_API_SECRET = saved;
    }
  });
});
