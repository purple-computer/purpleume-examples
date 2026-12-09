// The Worker and the MatchQueue Durable Object inside workerd. fetch to
// api.purpleume.com is stubbed: the tests check what would be sent.
import { runInDurableObject } from 'cloudflare:test';
import { env as testEnv, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Env } from '../src/index';
import type { MatchQueue } from '../src/match-queue';

const env = testEnv as unknown as Env;
const base = 'http://example.com';
type Sent = { method: string; path: string; body: any };
let sent: Sent[];

beforeEach(async () => {
  sent = [];
  // Stands in for the purpleUMe REST API: tokens and participant removal.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin !== 'https://api.purpleume.com') throw new Error(`unexpected fetch ${url}`);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    sent.push({ method: init?.method ?? 'GET', path: url.pathname + url.search, body });
    if (url.pathname === '/v1/tokens') return Response.json({ token: `token-for-${body.identity}-${body.room}` }, { status: 201 });
    return new Response(null, { status: 204 });
  });
  // A fresh queue for each test: forget bans, pairs and recent pairs.
  const stub = env.MATCH_QUEUE.get(env.MATCH_QUEUE.idFromName('world'));
  await runInDurableObject(stub, async (_instance: MatchQueue, state) => {
    await state.storage.deleteAll();
    for (const ws of state.getWebSockets()) ws.close(1000, 'test');
  });
});
afterEach(() => vi.restoreAllMocks());

async function visitor(): Promise<string> {
  const res = await exports.default.fetch(`${base}/api/visitor`, { method: 'POST' });
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

/** Opens the matching socket and collects its messages. */
async function openQueue(cookie: string, ip = '203.0.113.1') {
  const res = await exports.default.fetch(`${base}/api/match`, {
    headers: { upgrade: 'websocket', cookie, origin: base, 'cf-connecting-ip': ip },
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const messages: any[] = [];
  ws.addEventListener('message', (e) => {
    messages.push(JSON.parse(e.data as string));
  });
  ws.accept();
  return { ws, messages };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};
const postJson = (path: string, cookie: string, body: unknown) =>
  exports.default.fetch(`${base}${path}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('matching', () => {
  it('pairs two visitors and sends each a token for the same new room', async () => {
    const [a, b] = [await visitor(), await visitor()];
    const qa = await openQueue(a);
    await until(() => qa.messages.length === 1);
    expect(qa.messages[0]).toEqual({ type: 'waiting' });
    const qb = await openQueue(b, '203.0.113.2');
    await until(() => qa.messages.length === 2 && qb.messages.length === 2);
    const [ma, mb] = [qa.messages[1], qb.messages[1]];
    expect(ma.type).toBe('matched');
    expect(ma.room).toMatch(/^chat-[0-9a-f-]{36}$/);
    expect(mb.room).toBe(ma.room);
    expect(ma.token).not.toBe(mb.token);

    const tokens = sent.filter((s) => s.path === '/v1/tokens');
    expect(tokens).toHaveLength(2);
    for (const t of tokens) {
      expect(t.body).toMatchObject({ room: ma.room, ttl: 600, moderation: true, grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false } });
    }
    expect(new Set(tokens.map((t) => t.body.identity)).size).toBe(2);
  });

  it('does not pair a visitor with themselves (two tabs)', async () => {
    const a = await visitor();
    const q1 = await openQueue(a);
    const q2 = await openQueue(a);
    await new Promise((r) => setTimeout(r, 50));
    expect([...q1.messages, ...q2.messages].every((m) => m.type === 'waiting')).toBe(true);
    expect(sent).toHaveLength(0);
  });

  it('does not pair the same two again right away', async () => {
    const [a, b, c] = [await visitor(), await visitor(), await visitor()];
    const qa = await openQueue(a);
    const qb = await openQueue(b);
    await until(() => qa.messages.length === 2 && qb.messages.length === 2);
    // Both press Next: they queue again, and only a third visitor is a match.
    const qa2 = await openQueue(a);
    const qb2 = await openQueue(b);
    await new Promise((r) => setTimeout(r, 50));
    expect(qa2.messages).toEqual([{ type: 'waiting' }]);
    expect(qb2.messages).toEqual([{ type: 'waiting' }]);
    const qc = await openQueue(c);
    await until(() => qc.messages.length === 2);
    expect(qc.messages[1].type).toBe('matched');
    expect(qa2.messages.length + qb2.messages.length).toBe(3); // one of the two was paired with c
  });

  it('tells both when purpleUMe refuses the tokens', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(Response.json({ error: { code: 'unauthorized' } }, { status: 401 }));
    const qa = await openQueue(await visitor());
    const qb = await openQueue(await visitor());
    await until(() => qa.messages.length === 2 && qb.messages.length === 2);
    expect(qa.messages[1].type).toBe('error');
    expect(qb.messages[1].type).toBe('error');
  });
});

describe('who may do what', () => {
  it('refuses the queue without the cookie, with a changed cookie, or from another site', async () => {
    const plain = await exports.default.fetch(`${base}/api/match`, { headers: { upgrade: 'websocket', origin: base } });
    expect(plain.status).toBe(401);
    const forged = await exports.default.fetch(`${base}/api/match`, {
      headers: { upgrade: 'websocket', origin: base, cookie: `visitor=v-${crypto.randomUUID()}.${'0'.repeat(64)}` },
    });
    expect(forged.status).toBe(401);
    const cross = await exports.default.fetch(`${base}/api/match`, { headers: { upgrade: 'websocket', origin: 'https://evil.example', cookie: await visitor() } });
    expect(cross.status).toBe(403);
  });

  it('gives a fresh token only to the two people in the room', async () => {
    const [a, b, c] = [await visitor(), await visitor(), await visitor()];
    const qa = await openQueue(a);
    const qb = await openQueue(b);
    await until(() => qa.messages.length === 2 && qb.messages.length === 2);
    const room = qa.messages[1].room;
    expect((await postJson('/api/token', a, { room })).status).toBe(200);
    expect((await postJson('/api/token', c, { room })).status).toBe(403);
    expect((await postJson('/api/token', a, { room: 'chat-not-a-room' })).status).toBe(400);
  });
});

describe('reports and moderation', () => {
  it('report removes the peer with ban and keeps them out of the queue', async () => {
    const [a, b] = [await visitor(), await visitor()];
    const qa = await openQueue(a, '198.51.100.1');
    const qb = await openQueue(b, '198.51.100.2');
    await until(() => qa.messages.length === 2 && qb.messages.length === 2);
    const room = qa.messages[1].room;
    const bIdentity = sent.find((s) => s.path === '/v1/tokens' && s.body.identity !== decodeURIComponent(a.split('=')[1]!).split('.')[0])!.body.identity;

    expect((await postJson('/api/report', a, { room })).status).toBe(204);
    expect(sent).toContainEqual({ method: 'DELETE', path: `/v1/rooms/${room}/participants/${bIdentity}?ban=true`, body: undefined });
    // The reported one cannot get a new token, cannot queue, not even with a new cookie from the same IP.
    expect((await postJson('/api/token', b, { room })).status).toBe(403);
    const again = await openQueue(b, '198.51.100.9');
    await until(() => again.messages.length === 1);
    expect(again.messages[0]).toEqual({ type: 'banned' });
    const sameIp = await openQueue(await visitor(), '198.51.100.2');
    await until(() => sameIp.messages.length === 1);
    expect(sameIp.messages[0]).toEqual({ type: 'banned' });
    // Someone outside the room cannot report anyone in it.
    expect((await postJson('/api/report', await visitor(), { room })).status).toBe(403);
  });

  it('moderation.flagged from a signed webhook does the same to the flagged person', async () => {
    const body = JSON.stringify({
      id: 'evt_1',
      type: 'moderation.flagged',
      created: Math.floor(Date.now() / 1000),
      region: 'global',
      project: 'prj_test',
      data: { room: { name: 'chat-x' }, participant: { identity: 'v-flagged' }, category: 'nudity', action: 'block' },
    });
    const t = Math.floor(Date.now() / 1000);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PURPLEUME_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const deliver = (signature: string) =>
      exports.default.fetch(`${base}/webhooks/purpleume`, { method: 'POST', headers: { 'purpleume-signature': signature }, body });

    expect((await deliver(`t=${t},v1=${'0'.repeat(64)}`)).status).toBe(400);
    expect(sent).toHaveLength(0);
    expect((await deliver(`t=${t},v1=${mac}`)).status).toBe(204);
    expect(sent).toContainEqual({ method: 'DELETE', path: '/v1/rooms/chat-x/participants/v-flagged?ban=true', body: undefined });
    const stub = env.MATCH_QUEUE.get(env.MATCH_QUEUE.idFromName('world'));
    expect(await runInDurableObject(stub, (_i: MatchQueue, state) => state.storage.get('ban:v-flagged'))).toBeGreaterThan(Date.now());
  });

  it('the alarm deletes what has expired', async () => {
    const stub = env.MATCH_QUEUE.get(env.MATCH_QUEUE.idFromName('world'));
    await runInDurableObject(stub, async (instance: MatchQueue, state) => {
      await state.storage.put({ 'ban:old': Date.now() - 1, 'ban:new': Date.now() + 60000 });
      await instance.alarm();
      expect(await state.storage.get('ban:old')).toBeUndefined();
      expect(await state.storage.get('ban:new')).toBeDefined();
    });
  });
});

describe('the Worker', () => {
  it('serves the page and /healthz', async () => {
    expect(await (await exports.default.fetch(`${base}/healthz`)).text()).toBe('ok');
    const html = await (await exports.default.fetch(`${base}/`)).text();
    expect(html).toContain('/api/match');
    expect(html).not.toContain('pum_sk_');
  });
});
