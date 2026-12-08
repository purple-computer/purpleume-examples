// The API routes over HTTP, on a built copy of the application. The REST API
// is not called here: see moderation.test.ts.
import { fileURLToPath } from 'node:url';
import { decodeToken } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import { describe, expect, test } from 'vitest';

import { API_SECRET } from './secrets';

describe('API routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: { runtimeConfig: { purpleumeApiSecret: API_SECRET } },
  });

  /** POST as the visitor with this cookie (none: a new visitor). Returns the status, the body and the cookie. */
  async function post(path: string, cookie?: string) {
    const res = await fetch(path, { method: 'POST', headers: cookie ? { cookie: `random-chat-id=${cookie}` } : {} });
    const set = res.headers.get('set-cookie')?.match(/random-chat-id=([^;]+)/)?.[1];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, cookie: set ?? cookie };
  }

  test('the page and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Random video chat');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('two new visitors are paired, and each token is for the same room and that visitor only', async () => {
    const a = await post('/api/match');
    expect(a).toMatchObject({ status: 200, body: { status: 'waiting' } });
    expect(a.cookie).toMatch(/^u-[0-9a-f-]{36}$/);
    const b = await post('/api/match');
    expect(b.body.status).toBe('matched');
    const again = await post('/api/match', a.cookie);
    expect(again.body.status).toBe('matched');

    const ca = decodeToken(again.body.token).claims;
    const cb = decodeToken(b.body.token).claims;
    expect(ca.room).toBe(cb.room);
    expect(ca.sub).not.toBe(cb.sub);
    expect(ca.sub).not.toContain(a.cookie!.slice(2));
    expect(ca.moderation).toBe(true);

    // /api/token gives a new token for that room only, to those two only.
    const refreshed = await post('/api/token', a.cookie);
    expect(decodeToken(refreshed.body.token).claims).toMatchObject({ room: ca.room, sub: ca.sub });
    expect(await post('/api/token')).toMatchObject({ status: 404, body: { error: 'no match' } });
  });

  test('a visitor without a match cannot get a token or report anyone', async () => {
    const a = await post('/api/match');
    expect((await post('/api/token', a.cookie)).status).toBe(404);
    expect((await post('/api/report', a.cookie)).status).toBe(404);
    expect((await post('/api/report')).status).toBe(404);
    expect((await post('/api/leave', a.cookie)).status).toBe(204);
  });

  test('an unsigned webhook is refused', async () => {
    const res = await fetch('/api/webhooks/purpleume', { method: 'POST', body: '{"id":"evt_1","type":"moderation.flagged"}' });
    // No signing secret is set in this test: 500, and nothing is done.
    expect(res.status).toBe(500);
  });
});
