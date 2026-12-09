// The decisions in src/lib/server, with an in-memory store and a stand-in
// for the REST client. Nothing is sent to purpleUMe.
import { decodeToken, AccessToken } from '@purpleume/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { formatPrice, type Card } from '../src/lib/products.ts';
import { MemoryKv } from '../src/lib/server/kv.ts';
import { buy, join, onScreen, showNow, token, TTL, type Rest, type Show } from '../src/lib/server/show.ts';
import type { Session } from '../src/lib/server/shop.ts';
import { API_SECRET, HOST_PASSCODE } from './secrets.ts';

const host: Session = { id: 'h1', name: 'Hana', role: 'host' };
const viewer: Session = { id: 'v1', name: 'Vic', role: 'viewer' };
const viewer2: Session = { id: 'v2', name: 'Val', role: 'viewer' };

/** Records the messages the routes send through the REST API. */
function fakeRest(fail?: string): { rest: Rest; sent: [string, { topic?: string; payload: string; to?: unknown }][] } {
  const sent: [string, { topic?: string; payload: string; to?: unknown }][] = [];
  const rest = {
    rooms: {
      sendMessage: async (room: string, m: { topic?: string; payload: string; to?: unknown }) => {
        sent.push([room, m]);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
    },
  } as unknown as Rest;
  return { rest, sent };
}

let show: Show;
let sent: ReturnType<typeof fakeRest>['sent'];
beforeEach(() => {
  const f = fakeRest();
  sent = f.sent;
  show = { store: new MemoryKv(), rest: f.rest, room: 'shop-test', currency: 'usd' };
});

const cards = () => sent.map(([room, m]) => ({ room, topic: m.topic, to: m.to, card: JSON.parse(m.payload) as Card }));

describe('tokens', () => {
  const tokens = new AccessToken({ apiSecret: API_SECRET });

  test('the host goes on camera; viewers only watch and comment', () => {
    const h = token(tokens, 'shop-test', host).body as { token: string };
    const hc = decodeToken(h.token).claims;
    expect(hc.room).toBe('shop-test');
    expect(hc.sub).toBe('host-h1');
    expect(hc.exp - hc.iat).toBe(TTL);
    expect(hc.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
    const v = decodeToken((token(tokens, 'shop-test', viewer).body as { token: string }).token).claims;
    expect(v.sub).toBe('viewer-v1');
    expect(v.name).toBe('Vic');
    expect(v.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
  });

  test('no session gets no token', () => {
    expect(token(tokens, 'shop-test', null).status).toBe(401);
  });
});

describe('join', () => {
  test('the host passcode makes the host; no passcode makes a viewer', async () => {
    const h = await join(show.store, HOST_PASSCODE, '', { name: ' Hana ', passcode: HOST_PASSCODE });
    expect(h.body).toEqual({ role: 'host', name: 'Hana' });
    expect(h.session?.role).toBe('host');
    expect((await join(show.store, HOST_PASSCODE, '', { name: 'Vic' })).body).toEqual({ role: 'viewer', name: 'Vic' });
    expect((await join(show.store, HOST_PASSCODE, '', { name: '  ' })).status).toBe(400);
  });

  test('a wrong passcode is refused, and the eleventh try in ten minutes is limited', async () => {
    for (let i = 0; i < 10; i++) expect((await join(show.store, HOST_PASSCODE, '203.0.113.9', { name: 'Eve', passcode: 'nope' })).status).toBe(403);
    expect((await join(show.store, HOST_PASSCODE, '203.0.113.9', { name: 'Eve', passcode: 'nope' })).status).toBe(429);
    expect((await join(show.store, HOST_PASSCODE, '198.51.100.1', { name: 'Ann', passcode: 'nope' })).status).toBe(403);
  });

  test('a host passcode shorter than 12 characters lets nobody host', async () => {
    expect((await join(show.store, 'short', '', { name: 'Hana', passcode: 'short' })).status).toBe(403);
  });
});

describe('Show now and Buy', () => {
  test('Show now sends the card from the catalog to everyone, and late viewers read it', async () => {
    expect((await showNow(show, host, 'teapot')).status).toBe(200);
    const [m] = cards();
    expect(m).toEqual({ room: 'shop-test', topic: 'product', to: undefined, card: { id: 'teapot', name: 'Cast-iron teapot, 0.8 l', price: 6800, currency: 'usd', stock: 12, sold: 0 } });
    expect(((await onScreen(show, viewer)).body as { card: Card }).card.id).toBe('teapot');
    expect((await onScreen(show, null)).status).toBe(401);
  });

  test('viewers cannot show products, and unknown products are refused', async () => {
    expect((await showNow(show, viewer, 'teapot')).status).toBe(403);
    expect((await showNow(show, null, 'teapot')).status).toBe(401);
    expect((await showNow(show, host, 'nope')).status).toBe(404);
    expect(sent).toHaveLength(0);
  });

  test('the room not being open yet does not stop Show now; other errors do', async () => {
    expect((await showNow({ ...show, rest: fakeRest('not_found').rest }, host, 'mug')).status).toBe(200);
    await expect(showNow({ ...show, rest: fakeRest('unauthorized').rest }, host, 'mug')).rejects.toThrow('unauthorized');
  });

  test('a purchase updates the stock and sold count on every card', async () => {
    await showNow(show, host, 'mug');
    const res = await buy(show, viewer, 'mug');
    expect(res.status).toBe(200);
    const body = res.body as { order: { id: string; buyer: string; amount: number } };
    expect(body.order.id).toMatch(/^ord_/);
    expect(body.order.buyer).toBe('viewer-v1');
    expect(body.order.amount).toBe(2400);
    const last = cards().at(-1)!;
    expect([last.topic, last.card.stock, last.card.sold]).toEqual(['product', 29, 1]);
  });

  test('only the product on screen can be bought, and never more than the stock', async () => {
    await showNow(show, host, 'tray');
    expect((await buy(show, viewer, 'mug')).status).toBe(409);
    expect((await buy(show, null, 'tray')).status).toBe(401);
    // Eight trays, ten buyers at the same moment: eight orders.
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => buy(show, i % 2 ? viewer : viewer2, 'tray')));
    expect(results.filter((r) => r.status === 200)).toHaveLength(8);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
  });
});

test('prices are shown in the currency of the card', () => {
  expect(formatPrice({ price: 2400, currency: 'usd' }, 'en-US')).toBe('$24.00');
  expect(formatPrice({ price: 2400, currency: 'jpy' }, 'en-US')).toBe('¥2,400');
});

test('the lock gives up after about five seconds instead of waiting for ever', async () => {
  vi.useFakeTimers();
  try {
    const store = new MemoryKv();
    await store.add('lock:stuck', 1, 3600);
    const { withLock } = await import('../src/lib/server/kv.ts');
    const p = withLock(store, 'stuck', async () => 1);
    const settled = expect(p).rejects.toThrow('busy');
    await vi.advanceTimersByTimeAsync(6000);
    await settled;
  } finally {
    vi.useRealTimers();
  }
});

test('the Redis store uses the prefix, NX for the lock and a capped list', async () => {
  const calls: unknown[][] = [];
  const redis = new Proxy({}, { get: (_t, name) => async (...args: unknown[]) => (calls.push([name, ...args]), name === 'set' ? 'OK' : name === 'incr' ? 1 : null) });
  const { RedisKv } = await import('../src/lib/server/kv.ts');
  const kv = new RedisKv(redis as never, 'live-commerce:');
  expect(await kv.add('lock:x', 1, 5)).toBe(true);
  await kv.incr('tries:a', 600);
  await kv.push('orders', { id: 'o' }, 1000);
  expect(calls).toEqual([
    ['set', 'live-commerce:lock:x', 1, { nx: true, ex: 5 }],
    ['incr', 'live-commerce:tries:a'],
    ['expire', 'live-commerce:tries:a', 600],
    ['lpush', 'live-commerce:orders', { id: 'o' }],
    ['ltrim', 'live-commerce:orders', 0, 999],
  ]);
});
