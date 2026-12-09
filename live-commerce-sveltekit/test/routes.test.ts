// The join action and the endpoints, called the way SvelteKit calls them.
// Nothing is sent to purpleUMe: tokens are signed locally with a made-up
// secret, and the REST client is replaced by a stand-in that records the
// messages.
import { decodeToken } from '@purpleume/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { API_SECRET, HOST_PASSCODE } from './secrets.ts';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' as string | undefined,
  HOST_PASSCODE: 'host passcode for tests' as string | undefined,
  SHOW_ROOM: 'shop-test',
  CURRENCY: 'usd',
  UPSTASH_REDIS_REST_URL: undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined,
  KV_REST_API_URL: undefined,
  KV_REST_API_TOKEN: undefined,
}));
vi.mock('$app/env/private', () => env);

// The REST client: records sendMessage instead of calling purpleUMe.
const sent = vi.hoisted(() => [] as { room: string; topic?: string; payload: string }[]);
vi.mock('@purpleume/server', async (original) => {
  const real = await original<typeof import('@purpleume/server')>();
  class PurpleumeClient {
    rooms = { sendMessage: async (room: string, m: { topic?: string; payload: string }) => void sent.push({ room, ...m }) };
  }
  return { ...real, PurpleumeClient };
});

const { actions } = await import('../src/routes/+page.server.ts');
const token = await import('../src/routes/api/token/+server.ts');
const showRoute = await import('../src/routes/api/show/+server.ts');
const buyRoute = await import('../src/routes/api/buy/+server.ts');
const { GET: healthz } = await import('../src/routes/healthz/+server.ts');
const { COOKIE } = await import('../src/lib/server/session.ts');

type Any = never;

/** A cookie jar with the get and set that SvelteKit's `cookies` has. */
function jar() {
  const values = new Map<string, string>();
  const options = new Map<string, { httpOnly?: boolean }>();
  return {
    values,
    options,
    get: (name: string) => values.get(name),
    set: (name: string, value: string, opts: { httpOnly?: boolean }) => {
      values.set(name, value);
      options.set(name, opts);
    },
  };
}

async function joinAs(name: string, passcode = '', ip = '198.51.100.7') {
  const form = new FormData();
  form.set('name', name);
  form.set('passcode', passcode);
  const cookies = jar();
  const result = await actions.default({ request: new Request('http://localhost/', { method: 'POST', body: form }), cookies, getClientAddress: () => ip } as Any);
  return { cookies, result: result as { role?: string; name?: string; status?: number; data?: { error: string } } };
}

const post = (body: unknown) => new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeEach(() => void (sent.length = 0));

describe('joining', () => {
  test('the host passcode makes the host, no passcode a viewer, each with an HttpOnly cookie', async () => {
    const host = await joinAs('Hana', HOST_PASSCODE);
    expect(host.result).toEqual({ role: 'host', name: 'Hana' });
    expect(host.cookies.options.get(COOKIE)?.httpOnly).toBe(true);
    expect((await joinAs('Vic')).result).toEqual({ role: 'viewer', name: 'Vic' });
  });

  test('a wrong passcode and an empty name are refused, and set no cookie', async () => {
    const wrong = await joinAs('Eve', 'wrong passcode', '203.0.113.50');
    expect(wrong.result.status).toBe(403);
    expect(wrong.result.data?.error).toBe('wrong host passcode');
    expect(wrong.cookies.values.size).toBe(0);
    expect((await joinAs('  ')).result.status).toBe(400);
  });
});

describe('endpoints', () => {
  test('the token by role, and none without the cookie or with a changed one', async () => {
    expect((await token.POST({ cookies: jar() } as Any)).status).toBe(401);
    const host = await joinAs('Hana', HOST_PASSCODE);
    const h = decodeToken(((await (await token.POST({ cookies: host.cookies } as Any)).json()) as { token: string }).token).claims;
    expect([h.room, h.sub.startsWith('host-'), h.grants?.publish]).toEqual(['shop-test', true, true]);

    const viewer = await joinAs('Vic');
    const res = await token.POST({ cookies: viewer.cookies } as Any);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const v = decodeToken(((await res.json()) as { token: string }).token).claims;
    expect(v.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });

    const changed = jar();
    changed.values.set(COOKIE, viewer.cookies.values.get(COOKIE)!.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')));
    expect((await token.POST({ cookies: changed } as Any)).status).toBe(401);
  });

  test('Show now from the host sends the card to the room; viewers read it, buy it, and cannot show', async () => {
    const host = await joinAs('Hana', HOST_PASSCODE);
    const viewer = await joinAs('Vic');
    expect((await showRoute.POST({ cookies: viewer.cookies, request: post({ productId: 'mug' }) } as Any)).status).toBe(403);
    expect(await (await showRoute.GET({ cookies: viewer.cookies } as Any)).json()).toEqual({ card: null });
    expect((await buyRoute.POST({ cookies: viewer.cookies, request: post({ productId: 'mug' }) } as Any)).status).toBe(409);

    expect((await showRoute.POST({ cookies: host.cookies, request: post({ productId: 'mug' }) } as Any)).status).toBe(200);
    expect(sent.map((m) => [m.room, m.topic, JSON.parse(m.payload).id])).toEqual([['shop-test', 'product', 'mug']]);
    expect(((await (await showRoute.GET({ cookies: viewer.cookies } as Any)).json()) as { card: { id: string } }).card.id).toBe('mug');

    const bought = await buyRoute.POST({ cookies: viewer.cookies, request: post({ productId: 'mug' }) } as Any);
    expect(bought.status).toBe(200);
    const last = JSON.parse(sent.at(-1)!.payload) as { stock: number; sold: number };
    expect(last.sold).toBe(1);
    expect(last.stock).toBe(29);
  });

  test('/healthz answers 200 without touching purpleUMe', async () => {
    expect(((await healthz({} as Any)) as Response).status).toBe(200);
  });

  test('without the API secret the token endpoint says what to set', async () => {
    env.PURPLEUME_API_SECRET = undefined;
    let status = 0;
    try {
      await token.POST({ cookies: jar() } as Any);
    } catch (err) {
      status = (err as { status: number }).status;
    }
    env.PURPLEUME_API_SECRET = API_SECRET;
    expect(status).toBe(500);
  });
});
