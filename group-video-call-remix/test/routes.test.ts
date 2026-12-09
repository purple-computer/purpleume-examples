import { describe, expect, test } from 'vitest';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode for tests';
const { newMeetingId, roomOf } = await import('../app/lib/meetings.server');
const home = await import('../app/routes/home');
const meeting = await import('../app/routes/meeting');
const apiToken = await import('../app/routes/api.meetings.token');

/** The value a loader or action returned with data(), or threw. */
async function settle(run: () => unknown): Promise<{ status: number; body: unknown; headers?: Headers }> {
  try {
    const out = (await run()) as { type?: string; data?: unknown; init?: { status?: number; headers?: HeadersInit } } | Response;
    if (out instanceof Response) return { status: out.status, body: await out.text(), headers: out.headers };
    if (out && out.type === 'DataWithResponseInit') return { status: out.init?.status ?? 200, body: out.data, headers: new Headers(out.init?.headers) };
    return { status: 200, body: out };
  } catch (thrown) {
    if (thrown instanceof Response) return { status: thrown.status, body: await thrown.text() };
    const t = thrown as { data?: unknown; init?: { status?: number } };
    return { status: t.init?.status ?? 0, body: t.data };
  }
}

function form(path: string, fields: Record<string, string>, cookie?: string): Request {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return new Request(`http://localhost${path}`, { method: 'POST', body, headers: cookie ? { cookie } : {} });
}

const create = (passcode: string) => settle(() => home.action({ request: form('/', { passcode }), params: {} } as unknown as Parameters<typeof home.action>[0]));
const join = (id: string, name: string, cookie?: string) =>
  settle(() => meeting.action({ request: form(`/m/${id}`, { name }, cookie), params: { id } } as unknown as Parameters<typeof meeting.action>[0]));
const token = (id: string, cookie?: string, method = 'POST') =>
  settle(() =>
    apiToken.action({ request: new Request(`http://localhost/api/meetings/${id}/token`, { method, headers: cookie ? { cookie } : {} }), params: { id } } as unknown as Parameters<typeof apiToken.action>[0]),
  );

/** Joins through the meeting route's action and returns the session cookie. */
async function cookieFor(id: string, name: string): Promise<string> {
  const out = await join(id, name);
  expect(out.status).toBe(200);
  expect(out.body).toEqual({ joined: true });
  return (out.headers?.get('set-cookie') ?? '').split(';')[0] ?? '';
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

  test('the loader turns away a made-up meeting', async () => {
    const id = newMeetingId();
    expect(await settle(() => meeting.loader({ params: { id } } as unknown as Parameters<typeof meeting.loader>[0]))).toEqual({ status: 200, body: { id } });
    expect((await settle(() => meeting.loader({ params: { id: 'x' } } as unknown as Parameters<typeof meeting.loader>[0]))).status).toBe(404);
  });
});

describe('creating a meeting', () => {
  test('only the host passcode creates a meeting', async () => {
    expect((await create('wrong')).status).toBe(403);
    expect((await create('')).status).toBe(403);
    const out = await create('host passcode for tests');
    expect(out.status).toBe(200);
    const { path } = out.body as { path: string };
    expect(roomOf(path.replace('/m/', ''))).not.toBeNull();
  });

  test('a short host passcode in the environment is a setting error, not an open door', async () => {
    process.env.HOST_PASSCODE = 'short';
    try {
      const out = await create('short');
      expect(out.status).toBe(500);
      expect(String(out.body)).toMatch(/HOST_PASSCODE/);
    } finally {
      process.env.HOST_PASSCODE = 'host passcode for tests';
    }
  });
});

describe('tokens', () => {
  test('joining with a name gives a token for the meeting room, with a server-made identity', async () => {
    const id = newMeetingId();
    const out = await token(id, await cookieFor(id, '  Ana\u0000 '));
    expect(out.status).toBe(200);
    expect(out.headers?.get('cache-control')).toBe('no-store');
    const { claims } = decodeToken((out.body as { token: string }).token);
    expect(claims.room).toBe(roomOf(id));
    expect(claims.sub).toMatch(/^u-[0-9a-f-]{36}$/);
    expect(claims.name).toBe('Ana');
    expect(claims.exp - claims.iat).toBe(apiToken.TTL);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false });
  });

  test('no name, a made-up meeting, no cookie, a cookie of another meeting or a forged one: no token', async () => {
    const id = newMeetingId();
    expect((await join(id, '   ')).status).toBe(400);
    expect((await join('x', 'Ana')).status).toBe(404);
    expect((await token(id)).status).toBe(401);

    const other = newMeetingId();
    const cookie = await cookieFor(other, 'Bo');
    expect((await token(id, cookie)).status).toBe(401);
    expect((await token('nope', cookie)).status).toBe(404);
    expect((await token(other, cookie, 'GET')).status).toBe(405);

    const [name, value] = cookie.split('=');
    const forged = `${name}=${value.slice(0, -4)}AAAA`;
    expect((await token(other, forged)).status).toBe(401);
    expect((await token(other, cookie)).status).toBe(200);
  });

  test('the same cookie is the same person after a reload', async () => {
    const id = newMeetingId();
    const cookie = await cookieFor(id, 'Ana');
    const a = decodeToken(((await token(id, cookie)).body as { token: string }).token).claims.sub;
    const b = decodeToken(((await token(id, cookie)).body as { token: string }).token).claims.sub;
    expect(a).toBe(b);
  });
});
