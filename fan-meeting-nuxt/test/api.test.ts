// The routes over HTTP, on a built copy of the application. Nothing is sent
// to purpleUMe: tokens are signed locally with a made-up secret, and no fan
// is in a turn long enough for the server to ask who is in the room.
import { fileURLToPath } from 'node:url';
import { decodeToken } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import { describe, expect, test } from 'vitest';

import { API_SECRET, HOST_PASSCODE } from './secrets';

describe('routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: { runtimeConfig: { purpleumeApiSecret: API_SECRET, hostPasscode: HOST_PASSCODE, meetRoom: 'test-meet' } },
  });

  const call = (path: string, opts: { body?: unknown; cookie?: string; method?: string } = {}) =>
    fetch(path, {
      method: opts.method ?? 'POST',
      headers: { 'content-type': 'application/json', ...(opts.cookie ? { cookie: opts.cookie } : {}) },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;

  async function host(): Promise<string> {
    const res = await call('/api/host', { body: { passcode: HOST_PASSCODE } });
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    return cookieOf(res);
  }

  test('the pages and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Meet and greet');
    expect(await $fetch('/talent')).toContain('Passcode');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('staff routes need the passcode; tickets are issued and listed; the talent gets a token', async () => {
    expect((await call('/api/host', { body: { passcode: 'nope' } })).status).toBe(403);
    expect((await call('/api/host/token')).status).toBe(401);
    expect((await call('/api/host/tickets', { body: { count: 1, turnSeconds: 60 } })).status).toBe(401);
    expect((await call('/api/host/control', { body: { action: 'pause' } })).status).toBe(401);
    expect((await call('/api/host/state', { method: 'GET' })).status).toBe(401);
    const cookie = await host();
    expect(await (await call('/api/host', { method: 'GET', cookie })).json()).toEqual({ signedIn: true });
    expect(await $fetch('/talent', { headers: { cookie } })).toContain('Start the event');
    const { claims } = decodeToken((await (await call('/api/host/token', { cookie })).json()).token);
    expect([claims.sub, claims.room]).toEqual(['talent', 'test-meet']);
    expect((await call('/api/host/tickets', { cookie, body: { count: 2, turnSeconds: 5 } })).status).toBe(400);
    expect(await (await call('/api/host/tickets', { cookie, body: { count: 2, turnSeconds: 60 } })).json()).toEqual({ issued: 2 });
    const { tickets } = await (await call('/api/host/tickets', { cookie, method: 'GET' })).json();
    expect(tickets.length).toBe(2);
    expect(tickets[0].link).toMatch(/^http:\/\/[^/]+\/\?code=[0-9a-f-]{36}$/);
    expect((await call('/api/host/control', { cookie, body: { action: 'end' } })).status).toBe(404);
  });

  test('a fan redeems a ticket, is called by the poll, and only then gets a token', async () => {
    const cookie = await host();
    await call('/api/host/tickets', { cookie, body: { count: 2, turnSeconds: 60 } });
    const { tickets } = await (await call('/api/host/tickets', { cookie, method: 'GET' })).json();
    const codes = tickets.slice(-2).map((t: { link: string }) => new URL(t.link).searchParams.get('code'));
    expect((await call('/api/redeem', { body: { code: 'not-a-code', name: 'Ana' } })).status).toBe(404);
    expect((await call('/api/redeem', { body: { code: codes[0] } })).status).toBe(400);
    expect((await call('/api/turn', { method: 'GET' })).status).toBe(401);
    expect((await call('/api/token')).status).toBe(401);
    const first = cookieOf(await call('/api/redeem', { body: { code: codes[0], name: 'Ana' } }));
    const second = cookieOf(await call('/api/redeem', { body: { code: codes[1], name: 'Ben' } }));
    expect((await call('/api/token', { cookie: second })).status).toBe(403);
    // The poll itself calls the first fan.
    const a = await (await call('/api/turn', { method: 'GET', cookie: first })).json();
    expect([a.status, a.name]).toEqual(['called', 'Ana']);
    const { claims } = decodeToken((await (await call('/api/token', { cookie: first })).json()).token);
    expect([claims.name, claims.room, claims.moderation]).toEqual(['Ana', 'test-meet', true]);
    expect((await call('/api/token', { cookie: second })).status).toBe(403);
    // End this turn now: Ana's ticket is used. The REST call fails with the
    // made-up secret, so this checks only that the route needs the host.
    expect((await call('/api/host/control', { cookie: second, body: { action: 'end' } })).status).toBe(401);
  });
});
