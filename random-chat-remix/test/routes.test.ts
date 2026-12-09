import { beforeEach, describe, expect, test } from 'vitest';

import { ApiError, decodeToken, signWebhook } from '@purpleume/server';

import type { Rest } from '../app/lib/chat.server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PURPLEUME_WEBHOOK_SECRET = 'whsec_test_secret_for_the_routes';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;

const server = await import('../app/lib/chat.server');
const { MemoryStore } = await import('../app/lib/memory-store');
const match = await import('../app/routes/api.match');
const leave = await import('../app/routes/api.leave');
const token = await import('../app/routes/api.token');
const report = await import('../app/routes/api.report');
const webhook = await import('../app/routes/api.webhooks.purpleume');

type Removed = { room: string; identity: string; ban?: boolean };
let removed: Removed[] = [];

beforeEach(() => {
  // A fresh queue for each test, and a stand-in for the REST API.
  (globalThis as { randomChatStore?: unknown }).randomChatStore = new MemoryStore();
  removed = [];
  server.setPurpleume({
    participants: {
      remove: async (room: string, identity: string, opts?: { ban?: boolean }) => {
        if (identity === 'v-gone') throw new ApiError({ status: 404, code: 'not_found', message: 'gone' } as never);
        removed.push({ room, identity, ban: opts?.ban });
      },
    },
  } as unknown as Rest);
});

type Action = (args: never) => Promise<Response>;
function post(route: { action: Action }, cookie?: string, body?: string, headers: Record<string, string> = {}, method = 'POST'): Promise<Response> {
  const request = new Request('http://localhost/api', { method, body, headers: { ...headers, ...(cookie ? { cookie } : {}) } });
  return route.action({ request, params: {} } as never);
}

/** A visitor's cookie, as /api/match sets it on the first request. */
async function visitor(): Promise<{ cookie: string; first: Response }> {
  const first = await post(match);
  const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0];
  expect(cookie).toMatch(/^random-chat-id=u-[0-9a-f-]{36}$/);
  return { cookie, first };
}

describe('matching', () => {
  test('two visitors are paired into one room, each with their own identity and the written-out grants', async () => {
    const a = await visitor();
    expect(await a.first.json()).toEqual({ status: 'waiting' });
    const b = await visitor();
    const tb = decodeToken(((await b.first.json()) as { token: string }).token).claims;
    const ra = await post(match, a.cookie);
    expect(ra.headers.get('set-cookie')).toBeNull();
    const ta = decodeToken(((await ra.json()) as { token: string }).token).claims;
    expect(ta.room).toBe(tb.room);
    expect(ta.room).toMatch(/^random-[0-9a-f-]{36}$/);
    expect(ta.sub).not.toBe(tb.sub);
    expect(ta.sub).toMatch(/^v-[0-9a-f]{32}$/);
    expect(a.cookie).not.toContain(ta.sub);
    expect(ta.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
    expect(ta.exp - ta.iat).toBe(600);
    // A fresh token for the same room and identity, for getToken.
    const again = decodeToken(((await (await post(token, a.cookie)).json()) as { token: string }).token).claims;
    expect([again.room, again.sub]).toEqual([ta.room, ta.sub]);
  });

  test('no cookie or no match: no token; GET is refused', async () => {
    expect((await post(token)).status).toBe(404);
    const a = await visitor();
    await post(leave, a.cookie);
    expect((await post(token, a.cookie)).status).toBe(404);
    expect((await post(match, a.cookie, undefined, {}, 'GET')).status).toBe(405);
  });
});

describe('reports and moderation', () => {
  test('a report removes and bans the peer the server paired, who then cannot match', async () => {
    const a = await visitor();
    const b = await visitor();
    const tb = decodeToken(((await b.first.json()) as { token: string }).token).claims;
    expect((await post(report, a.cookie)).status).toBe(204);
    expect(removed).toEqual([{ room: tb.room, identity: tb.sub, ban: true }]);
    expect((await post(match, b.cookie)).status).toBe(403);
    expect((await post(match, a.cookie)).status).toBe(200);
  });

  test('a report without a match does nothing', async () => {
    const a = await visitor();
    expect((await post(report, a.cookie)).status).toBe(404);
    expect((await post(report)).status).toBe(404);
    expect(removed).toEqual([]);
  });

  function flagged(identity: string, room = 'random-room-1'): string {
    return JSON.stringify({ id: 'evt_1', type: 'moderation.flagged', created: Math.floor(Date.now() / 1000), data: { room: { name: room }, participant: { identity }, category: 'sexual', action: 'blur' } });
  }

  test('a signed moderation.flagged removes and bans that participant', async () => {
    const body = flagged('v-someone');
    const res = await post(webhook, undefined, body, { 'purpleume-signature': signWebhook(body, process.env.PURPLEUME_WEBHOOK_SECRET!, Date.now() / 1000) });
    expect(res.status).toBe(204);
    expect(removed).toEqual([{ room: 'random-room-1', identity: 'v-someone', ban: true }]);
    // Already gone from the room: still 204.
    const gone = flagged('v-gone');
    expect((await post(webhook, undefined, gone, { 'purpleume-signature': signWebhook(gone, process.env.PURPLEUME_WEBHOOK_SECRET!, Date.now() / 1000) })).status).toBe(204);
  });

  test('a bad signature, or a body changed after signing, is a 400 and removes nobody', async () => {
    const body = flagged('v-someone');
    const sig = signWebhook(body, process.env.PURPLEUME_WEBHOOK_SECRET!, Date.now() / 1000);
    expect((await post(webhook, undefined, body.replace('v-someone', 'v-other'), { 'purpleume-signature': sig })).status).toBe(400);
    expect((await post(webhook, undefined, body, { 'purpleume-signature': signWebhook(body, 'whsec_wrong', Date.now() / 1000) })).status).toBe(400);
    expect((await post(webhook, undefined, body)).status).toBe(400);
    expect(removed).toEqual([]);
  });
});
