// The routes over HTTP, on a built copy of the application. Nothing is sent
// to purpleUMe: tokens are signed locally with a made-up secret.
import { fileURLToPath } from 'node:url';
import { decodeToken } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import { describe, expect, test } from 'vitest';

import { API_SECRET, HOST_PASSCODE } from './secrets';

describe('routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: { runtimeConfig: { purpleumeApiSecret: API_SECRET, hostPasscode: HOST_PASSCODE } },
  });

  const post = (path: string, body?: unknown, cookie?: string) =>
    fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });

  test('the start page and the health check answer', async () => {
    expect(await $fetch('/')).toContain('New meeting');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('only the host passcode creates a meeting; its page opens, a made-up one is a 404', async () => {
    expect((await post('/api/meetings', { passcode: 'wrong' })).status).toBe(403);
    const res = await post('/api/meetings', { passcode: HOST_PASSCODE });
    const { id, path } = await res.json();
    expect(path).toBe(`/m/${id}`);
    expect((await fetch(path)).status).toBe(200);
    expect((await fetch('/m/aaaaaaaaaa-000000000000')).status).toBe(404);
  });

  test('a name gives a cookie, and the cookie a token for that meeting only', async () => {
    const { id } = await (await post('/api/meetings', { passcode: HOST_PASSCODE })).json();
    expect((await post(`/api/meetings/${id}/join`, { name: '  ' })).status).toBe(400);
    expect((await post(`/api/meetings/${id}/token`)).status).toBe(401);
    const joined = await post(`/api/meetings/${id}/join`, { name: 'Ana' });
    expect(joined.status).toBe(204);
    const cookie = joined.headers.get('set-cookie')!.split(';')[0]!;
    expect(joined.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    const res = await post(`/api/meetings/${id}/token`, undefined, cookie);
    const { claims } = decodeToken((await res.json()).token);
    expect(claims.name).toBe('Ana');
    expect(claims.room).toMatch(/^meet-/);
    const { id: other } = await (await post('/api/meetings', { passcode: HOST_PASSCODE })).json();
    expect((await post(`/api/meetings/${other}/token`, undefined, cookie)).status).toBe(403);
  });
});
