// The routes over HTTP, on a built copy of the application. Nothing is sent
// to purpleUMe: tokens are signed locally with a made-up secret, and the
// routes that send a message are not called here (see show.test.ts).
import { fileURLToPath } from 'node:url';
import { decodeToken } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import { describe, expect, test } from 'vitest';

import { API_SECRET, HOST_PASSCODE } from './secrets';

describe('routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: { runtimeConfig: { purpleumeApiSecret: API_SECRET, hostPasscode: HOST_PASSCODE, showRoom: 'shop-test' } },
  });

  const post = (path: string, body?: unknown, cookie?: string) =>
    fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;

  test('the join page and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Host passcode');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('joining gives an HttpOnly cookie, and the cookie a token by role', async () => {
    expect((await post('/api/token')).status).toBe(401);
    expect((await post('/api/join', { name: 'Eve', passcode: 'wrong' })).status).toBe(403);

    const asHost = await post('/api/join', { name: 'Hana', passcode: HOST_PASSCODE });
    expect(await asHost.json()).toEqual({ role: 'host', name: 'Hana' });
    expect(asHost.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    const h = decodeToken((await (await post('/api/token', undefined, cookieOf(asHost))).json()).token).claims;
    expect([h.room, h.sub.startsWith('host-'), h.grants?.publish]).toEqual(['shop-test', true, true]);

    const asViewer = await post('/api/join', { name: 'Vic' });
    const v = decodeToken((await (await post('/api/token', undefined, cookieOf(asViewer))).json()).token).claims;
    expect(v.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });

    // A changed cookie is no session.
    expect((await post('/api/token', undefined, cookieOf(asViewer).replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')))).status).toBe(401);
  });

  test('viewers cannot show products or buy what is not on screen', async () => {
    const cookie = cookieOf(await post('/api/join', { name: 'Vic' }));
    expect((await post('/api/show', { productId: 'mug' }, cookie)).status).toBe(403);
    expect(await (await fetch('/api/show', { headers: { cookie } })).json()).toEqual({ card: null });
    expect((await post('/api/buy', { productId: 'mug' }, cookie)).status).toBe(409);
  });
});
