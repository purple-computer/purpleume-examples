// The +server.ts routes, called as SvelteKit calls them, with a cookie jar of
// one visitor each. The REST API is not called here: see moderation.test.ts.
import { decodeToken, signWebhook } from '@purpleume/server';
import { describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' as string | undefined,
  PURPLEUME_WEBHOOK_SECRET: undefined as string | undefined,
}));
vi.mock('$app/env/private', () => ({
  get PURPLEUME_API_SECRET() {
    return env.PURPLEUME_API_SECRET;
  },
  get PURPLEUME_WEBHOOK_SECRET() {
    return env.PURPLEUME_WEBHOOK_SECRET;
  },
  // No Redis: the queue is in memory, as on your computer.
  UPSTASH_REDIS_REST_URL: undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined,
  KV_REST_API_URL: undefined,
  KV_REST_API_TOKEN: undefined,
  VERCEL: undefined,
}));
vi.mock('$app/env', () => ({ dev: true }));

const match = await import('../src/routes/api/match/+server.ts');
const token = await import('../src/routes/api/token/+server.ts');
const report = await import('../src/routes/api/report/+server.ts');
const leave = await import('../src/routes/api/leave/+server.ts');
const webhook = await import('../src/routes/api/webhooks/purpleume/+server.ts');

type Handler = (event: never) => Response | Promise<Response>;

/** POSTs as the visitor with this cookie (none: a new visitor). Returns the status, the body and the cookie. */
async function post(handler: Handler, cookie?: string) {
  let set: string | undefined;
  const cookies = { get: (name: string) => (name === 'random-chat-id' ? cookie : undefined), set: (_n: string, value: string) => (set = value) };
  const event = { request: new Request('http://localhost/api', { method: 'POST' }), cookies, getClientAddress: () => '127.0.0.1' };
  const res = await handler(event as never);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, cookie: set ?? cookie, cache: res.headers.get('cache-control') };
}

describe('API routes', () => {
  test('two new visitors are paired, and each token is for the same room and that visitor only', async () => {
    const a = await post(match.POST);
    expect(a).toMatchObject({ status: 200, body: { status: 'waiting' }, cache: 'no-store' });
    expect(a.cookie).toMatch(/^u-[0-9a-f-]{36}$/);
    const b = await post(match.POST);
    expect(b.body.status).toBe('matched');
    const again = await post(match.POST, a.cookie);
    expect(again.body.status).toBe('matched');

    const ca = decodeToken(again.body.token).claims;
    const cb = decodeToken(b.body.token).claims;
    expect(ca.room).toBe(cb.room);
    expect(ca.sub).not.toBe(cb.sub);
    expect(ca.sub).not.toContain(a.cookie!.slice(2));
    expect(ca.moderation).toBe(true);

    // /api/token gives a new token for that room only, to those two only.
    const refreshed = await post(token.POST, a.cookie);
    expect(decodeToken(refreshed.body.token).claims).toMatchObject({ room: ca.room, sub: ca.sub });
    expect(await post(token.POST)).toMatchObject({ status: 404, body: { error: 'no match' } });
  });

  test('a visitor without a match cannot get a token or report anyone', async () => {
    const a = await post(match.POST);
    expect((await post(token.POST, a.cookie)).status).toBe(404);
    expect((await post(report.POST, a.cookie)).status).toBe(404);
    expect((await post(report.POST)).status).toBe(404);
    expect((await post(leave.POST, a.cookie)).status).toBe(204);
  });

  test('without the API key secret the routes say what to set', async () => {
    env.PURPLEUME_API_SECRET = undefined;
    try {
      const res = await post(match.POST);
      expect(res.status).toBe(500);
      expect(res.body.error).toMatch(/PURPLEUME_API_SECRET/);
    } finally {
      env.PURPLEUME_API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
    }
  });

  test('the webhook route checks the signature on the raw body', async () => {
    const deliver = async (body: string, signature?: string) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (signature) headers['purpleume-signature'] = signature;
      const request = new Request('http://localhost/api/webhooks/purpleume', { method: 'POST', headers, body });
      return (await webhook.POST({ request } as never)).status;
    };
    const body = JSON.stringify({ id: 'evt_1', type: 'participant.joined', created: Math.floor(Date.now() / 1000), data: {} });
    // No signing secret set: nothing is accepted.
    expect(await deliver(body)).toBe(500);
    env.PURPLEUME_WEBHOOK_SECRET = 'whsec_test_random_chat';
    try {
      expect(await deliver(body)).toBe(400);
      expect(await deliver(body, signWebhook(body, 'whsec_someone_else', new Date()))).toBe(400);
      expect(await deliver(body, signWebhook(body, 'whsec_test_random_chat', new Date()))).toBe(204);
    } finally {
      env.PURPLEUME_WEBHOOK_SECRET = undefined;
    }
  });
});
