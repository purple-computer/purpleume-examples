import { describe, expect, test } from 'vitest';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const lobby = await import('../app/routes/lobby');
const room = await import('../app/routes/room');
const apiToken = await import('../app/routes/api.token');

type Args = Parameters<typeof room.loader>[0];

/** Signs in through the lobby's action and returns the session cookie. */
async function signIn(name = 'Ana', roomId = 'lobby'): Promise<string> {
  const form = new FormData();
  form.set('name', name);
  form.set('room', roomId);
  const res = (await lobby.action({ request: new Request('http://localhost/', { method: 'POST', body: form }), params: {} } as unknown as Parameters<typeof lobby.action>[0])) as Response;
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe(`/rooms/${roomId}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

function get(path: string, cookie?: string): Request {
  return new Request(`http://localhost${path}`, { headers: cookie ? { cookie } : {} });
}

function postToken(body: unknown, cookie?: string): Request {
  return new Request('http://localhost/api/token', { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
}

/** The value a loader or action returned with data(), or threw. */
async function settle(run: () => unknown): Promise<{ status: number; body: unknown; location?: string | null }> {
  try {
    const out = (await run()) as { type?: string; data?: unknown; init?: { status?: number } } | Response;
    if (out instanceof Response) return { status: out.status, body: await out.text(), location: out.headers.get('location') };
    if (out && out.type === 'DataWithResponseInit') return { status: out.init?.status ?? 200, body: out.data };
    return { status: 200, body: out };
  } catch (thrown) {
    if (thrown instanceof Response) return { status: thrown.status, body: await thrown.text(), location: thrown.headers.get('location') };
    const t = thrown as { data?: unknown; init?: { status?: number } };
    return { status: t.init?.status ?? 0, body: t.data };
  }
}

describe('room loader', () => {
  test('a signed-in member gets a token for this room, with their user id as identity', async () => {
    const cookie = await signIn('Ana');
    const out = await settle(() => room.loader({ request: get('/rooms/lobby', cookie), params: { roomId: 'lobby' } } as unknown as Args));
    expect(out.status).toBe(200);
    const { token, name } = out.body as { token: string; name: string };
    expect(name).toBe('Ana');
    const { claims } = decodeToken(token);
    expect(claims.room).toBe('rr-lobby');
    expect(claims.sub).toMatch(/^user-[0-9a-f-]{36}$/);
    expect(claims.grants?.sources).toEqual(['camera', 'microphone', 'screen']);
    expect(claims.grants?.message).toBe(false);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
  });

  test('without a session it redirects to the lobby, keeping the room', async () => {
    const out = await settle(() => room.loader({ request: get('/rooms/lobby'), params: { roomId: 'lobby' } } as unknown as Args));
    expect(out.status).toBe(302);
    expect(out.location).toBe('/?room=lobby');
  });

  test('a room name the app does not accept answers 403', async () => {
    const cookie = await signIn();
    const out = await settle(() => room.loader({ request: get('/rooms/NO', cookie), params: { roomId: 'NO' } } as unknown as Args));
    expect(out.status).toBe(403);
  });

  test('a forged cookie is not a session', async () => {
    const out = await settle(() => room.loader({ request: get('/rooms/lobby', '__session=eyJ1c2VySWQiOiJ1c2VyLXgiLCJuYW1lIjoiWCJ9.bad'), params: { roomId: 'lobby' } } as unknown as Args));
    expect(out.status).toBe(302);
  });

  test('the call does not restart when the page revalidates in the same room', () => {
    const args = (a: string, b: string) => ({ currentParams: { roomId: a }, nextParams: { roomId: b } }) as unknown as Parameters<typeof room.shouldRevalidate>[0];
    expect(room.shouldRevalidate(args('lobby', 'lobby'))).toBe(false);
    expect(room.shouldRevalidate(args('lobby', 'other'))).toBe(true);
  });
});

describe('POST /api/token', () => {
  test('gives the same identity as the loader, for getToken', async () => {
    const cookie = await signIn('Ben');
    const first = await settle(() => room.loader({ request: get('/rooms/lobby', cookie), params: { roomId: 'lobby' } } as unknown as Args));
    const fresh = await settle(() => apiToken.action({ request: postToken({ room: 'lobby', identity: 'someone-else' }, cookie), params: {} } as unknown as Parameters<typeof apiToken.action>[0]));
    expect(fresh.status).toBe(200);
    const a = decodeToken((first.body as { token: string }).token).claims;
    const b = decodeToken((fresh.body as { token: string }).token).claims;
    expect(b.sub).toBe(a.sub);
    expect(b.room).toBe('rr-lobby');
  });

  test('answers 401 without a session and 403 for a bad room', async () => {
    const anon = await settle(() => apiToken.action({ request: postToken({ room: 'lobby' }), params: {} } as unknown as Parameters<typeof apiToken.action>[0]));
    expect(anon.status).toBe(401);
    const cookie = await signIn();
    const bad = await settle(() => apiToken.action({ request: postToken({ room: '../x' }, cookie), params: {} } as unknown as Parameters<typeof apiToken.action>[0]));
    expect(bad.status).toBe(403);
  });
});

describe('lobby action', () => {
  test('refuses a bad name or room', async () => {
    for (const [name, roomId] of [['', 'lobby'], ['Ana', 'x']]) {
      const form = new FormData();
      form.set('name', name as string);
      form.set('room', roomId as string);
      const out = await settle(() => lobby.action({ request: new Request('http://localhost/', { method: 'POST', body: form }), params: {} } as unknown as Parameters<typeof lobby.action>[0]));
      expect(out.status).toBe(400);
    }
  });
});
