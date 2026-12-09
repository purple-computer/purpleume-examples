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

  /** A request as the user with this id (none: signed out). Returns the status and the body. */
  async function as(user: string | null, method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user) headers.cookie = `dating-call-user=${user}`;
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  test('the page and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Video call for a dating app');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('signing in sets the cookie; signed out, nothing works', async () => {
    const res = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"user":"sam"}' });
    expect(res.headers.get('set-cookie')).toMatch(/^dating-call-user=sam;/);
    expect((await as(null, 'GET', '/api/call')).status).toBe(401);
    expect((await as(null, 'POST', '/api/call', { to: 'sam' })).status).toBe(401);
    expect((await as('mallory', 'GET', '/api/call')).status).toBe(401);
  });

  test('a call rings, is answered, and only the two people in it get a token for its room', async () => {
    expect((await as('alex', 'POST', '/api/call', { to: 'alex' })).status).toBe(403);
    const started = await as('alex', 'POST', '/api/call', { to: 'sam' });
    expect(started.body.call).toMatchObject({ state: 'ringing', direction: 'outgoing', peer: { id: 'sam', name: 'Sam' } });
    const id = started.body.call.id as string;
    expect(id).toMatch(/^call-[0-9a-f-]{36}$/);

    // Busy while it rings.
    expect(await as('sam', 'POST', '/api/call', { to: 'alex' })).toMatchObject({ status: 409, body: { error: 'busy' } });
    expect((await as('sam', 'GET', '/api/call')).body.call).toMatchObject({ id, state: 'ringing', direction: 'incoming' });
    // No token before it is answered, and only Sam can answer.
    expect(await as('alex', 'POST', '/api/token', { id })).toMatchObject({ status: 409, body: { error: 'the call is ringing' } });
    expect((await as('alex', 'POST', '/api/call/accept', { id })).status).toBe(409);
    expect((await as('sam', 'POST', '/api/call/accept', { id })).body.call.state).toBe('active');

    const a = decodeToken((await as('alex', 'POST', '/api/token', { id })).body.token).claims;
    const s = decodeToken((await as('sam', 'POST', '/api/token', { id })).body.token).claims;
    expect([a.room, a.sub, s.room, s.sub]).toEqual([id, 'alex', id, 'sam']);
    expect(a.moderation).toBe(true);
    expect(await as('alex', 'POST', '/api/token', { id: 'call-0b6f3f0e-6a59-4bd8-9a39-2f8d1f4d2c11' })).toMatchObject({ status: 404 });
    expect(await as('alex', 'POST', '/api/token', { id: '../x' })).toMatchObject({ status: 404 });

    // Hang up: ended for both, and no more tokens.
    expect((await as('sam', 'POST', '/api/call/end', { id })).body.call).toMatchObject({ state: 'ended', reason: 'hung_up', endedByMe: true });
    expect((await as('alex', 'GET', '/api/call')).body.call).toMatchObject({ reason: 'hung_up', endedByMe: false });
    expect((await as('alex', 'POST', '/api/token', { id })).status).toBe(409);
  });

  test('an unsigned webhook is refused', async () => {
    const res = await fetch('/api/webhooks/purpleume', { method: 'POST', body: '{"id":"evt_1","type":"moderation.flagged"}' });
    // No signing secret is set in this test: 500, and nothing is done.
    expect(res.status).toBe(500);
  });
});
