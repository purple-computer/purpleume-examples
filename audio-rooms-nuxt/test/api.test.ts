// The API routes over HTTP, on a built copy of the application. Routes that
// call the REST API are only checked up to the host check here: see
// rooms.test.ts for what they send.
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

  /** A visitor: their cookies, kept between requests. */
  function visitor() {
    let cookies: Record<string, string> = {};
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(path, {
        method,
        headers: {
          cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '),
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(';');
        const [k, v] = pair!.split('=');
        cookies = { ...cookies, [k!]: v! };
      }
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
  }

  test('the page and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Live audio rooms');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('a host opens a room; tokens follow the role; strangers cannot use the host routes', async () => {
    const host = visitor();
    expect((await host('POST', '/api/rooms', { topic: 'Jazz' })).status).toBe(401);
    expect((await host('POST', '/api/session', { name: '  Hana  ' })).body).toEqual({ name: 'Hana' });
    const created = await host('POST', '/api/rooms', { topic: 'Friday jazz' });
    expect(created.status).toBe(201);
    const id: string = created.body.id;
    expect(id).toMatch(/^friday-jazz-[0-9a-f]{10}$/);

    const hostToken = await host('POST', `/api/rooms/${id}/token`);
    const hc = decodeToken(hostToken.body.token).claims;
    expect(hostToken.body.role).toBe('host');
    expect(hc).toMatchObject({ room: id, name: 'Hana', maxResolution: 'audio', grants: { publish: true, sources: ['microphone'] } });

    const lee = visitor();
    expect((await lee('POST', `/api/rooms/${id}/token`)).status).toBe(401);
    await lee('POST', '/api/session', { name: 'Lee' });
    const leeToken = await lee('POST', `/api/rooms/${id}/token`);
    const lc = decodeToken(leeToken.body.token).claims;
    expect(leeToken.body.role).toBe('listener');
    expect(lc).toMatchObject({ room: id, name: 'Lee', grants: { publish: false } });
    expect(lc.sub).not.toBe(hc.sub);

    const info = await lee('GET', `/api/rooms/${id}`);
    expect(info.body).toMatchObject({ topic: 'Friday jazz', host: hc.sub, hostName: 'Hana', me: { identity: lc.sub, role: 'listener' } });

    // A listener cannot invite, mute, move, remove or end.
    for (const action of ['invite', 'mute', 'audience', 'remove', 'end']) {
      expect((await lee('POST', `/api/rooms/${id}/${action}`, { identity: lc.sub })).status).toBe(403);
    }
    // The host must name someone else.
    expect((await host('POST', `/api/rooms/${id}/invite`, {})).status).toBe(400);
    expect((await host('POST', `/api/rooms/${id}/invite`, { identity: hc.sub })).status).toBe(400);

    const list = await lee('GET', '/api/rooms');
    expect(list.body).toContainEqual({ id, topic: 'Friday jazz', speakers: ['Hana'] });
  });

  test('unknown rooms and bad input', async () => {
    const v = visitor();
    await v('POST', '/api/session', { name: 'Ana' });
    expect((await v('POST', '/api/rooms/nope-0123456789/token')).status).toBe(404);
    expect((await v('POST', '/api/rooms/..%2F/token')).status).toBe(404);
    expect((await v('POST', '/api/rooms', { topic: '   ' })).status).toBe(400);
    expect((await v('POST', '/api/session', { name: '' })).status).toBe(400);
  });
});
