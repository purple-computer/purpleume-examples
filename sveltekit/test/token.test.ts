import { describe, expect, test, vi } from 'vitest';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
const SECRET = vi.hoisted(() => `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`);
vi.mock('$app/env/private', () => ({ PURPLEUME_API_SECRET: SECRET }));

const { POST } = await import('../src/routes/api/token/+server.ts');
const { handle } = await import('../src/hooks.server.ts');
const { load: callLoad } = await import('../src/routes/call/[room]/+page.server.ts');
const { actions } = await import('../src/routes/+page.server.ts');
const { COOKIE, sign, verify, newUser } = await import('../src/lib/server/session.ts');

const ana = newUser('Ana');

/** Runs a SvelteKit handler and returns its Response, or the status it threw. */
async function status(run: () => unknown): Promise<number> {
  try {
    const res = await run();
    return res instanceof Response ? res.status : 200;
  } catch (err) {
    return (err as { status?: number }).status ?? 0;
  }
}

function tokenRequest(body: unknown, user: typeof ana | null) {
  const request = new Request('http://localhost/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { request, locals: { user } } as unknown as Parameters<typeof POST>[0];
}

describe('POST /api/token', () => {
  test('mints a token for the signed-in user and the room, camera and microphone only', async () => {
    const res = (await POST(tokenRequest({ room: 'lobby' }, ana))) as Response;
    expect(res.status).toBe(200);
    const { claims } = decodeToken(((await res.json()) as { token: string }).token);
    expect(claims.room).toBe('sk-lobby');
    expect(claims.sub).toBe(ana.id);
    expect(claims.name).toBe('Ana');
    expect(claims.grants?.sources).toEqual(['camera', 'microphone']);
    expect(claims.grants?.message).toBe(false);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
  });

  test('answers 401 without a signed-in user', async () => {
    expect(await status(() => POST(tokenRequest({ room: 'lobby' }, null)))).toBe(401);
  });

  test('answers 403 for a room name the app does not accept', async () => {
    for (const room of ['ab', '../x', 'Has Space', 42, undefined]) {
      expect(await status(() => POST(tokenRequest({ room }, ana)))).toBe(403);
    }
  });

  test('takes the identity from the cookie, never from the body', async () => {
    const res = (await POST(tokenRequest({ room: 'lobby', identity: 'someone-else' }, ana))) as Response;
    expect(decodeToken(((await res.json()) as { token: string }).token).claims.sub).toBe(ana.id);
  });
});

describe('session cookie', () => {
  test('hooks.server.ts puts the user of a signed cookie in locals', async () => {
    const locals: { user?: unknown } = {};
    const event = { locals, cookies: { get: (n: string) => (n === COOKIE ? sign(SECRET, ana) : undefined) } };
    await handle({ event, resolve: async () => new Response('ok') } as unknown as Parameters<typeof handle>[0]);
    expect(locals.user).toEqual(ana);
  });

  test('a changed cookie is refused', () => {
    const value = sign(SECRET, ana);
    const other = newUser('Ben');
    const swapped = value.replace(ana.id, other.id);
    expect(verify(SECRET, swapped)).toBeNull();
    expect(verify(SECRET, 'nonsense')).toBeNull();
    expect(verify(`${SECRET}x`, value)).toBeNull();
    expect(verify(SECRET, undefined)).toBeNull();
  });
});

describe('pages', () => {
  test('the call page sends a visitor without a session to the join form', async () => {
    const run = () => callLoad({ locals: { user: null }, params: { room: 'lobby' } } as unknown as Parameters<typeof callLoad>[0]);
    expect(await status(run)).toBe(303);
    expect(await status(() => callLoad({ locals: { user: ana }, params: { room: 'NO' } } as unknown as Parameters<typeof callLoad>[0]))).toBe(404);
  });

  test('the join action sets a signed cookie and opens the call page', async () => {
    const set = vi.fn();
    const form = new FormData();
    form.set('room', 'Lobby');
    form.set('name', 'Ana');
    const event = { request: new Request('http://localhost/', { method: 'POST', body: form }), cookies: { set }, locals: { user: null } };
    let location = '';
    try {
      await actions.default(event as unknown as Parameters<typeof actions.default>[0]);
    } catch (err) {
      location = (err as { location?: string }).location ?? '';
    }
    expect(location).toBe('/call/lobby');
    const [name, value, options] = set.mock.calls[0] as [string, string, { httpOnly: boolean }];
    expect(name).toBe(COOKIE);
    expect(verify(SECRET, value)?.name).toBe('Ana');
    expect(options.httpOnly).toBe(true);
  });

  test('the join action refuses a bad name', async () => {
    const form = new FormData();
    form.set('room', 'lobby');
    form.set('name', '');
    const event = { request: new Request('http://localhost/', { method: 'POST', body: form }), cookies: { set: vi.fn() }, locals: { user: null } };
    const result = (await actions.default(event as unknown as Parameters<typeof actions.default>[0])) as { status: number };
    expect(result.status).toBe(400);
  });
});
