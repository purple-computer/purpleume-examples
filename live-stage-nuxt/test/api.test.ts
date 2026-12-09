// The API routes over HTTP, on a built copy of the application. The REST API
// is not called here (send-back is in stage.test.ts).
import { fileURLToPath } from 'node:url';
import { decodeToken } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import { describe, expect, test } from 'vitest';

import { API_SECRET } from './secrets';

const PASSCODE = 'e2e passcode of the host';

describe('API routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: { runtimeConfig: { purpleumeApiSecret: API_SECRET, hostPasscode: PASSCODE } },
  });

  /** POST with these cookies. Returns the status, the body and the cookies set. */
  async function post(path: string, body?: unknown, cookie = '') {
    const res = await fetch(path, {
      method: 'POST',
      headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, cookie: set };
  }

  test('the pages and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Live stage');
    expect(await $fetch('/host')).toContain('Live stage: host');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('a new viewer gets a cookie and a view-only token; without the cookie there is no token', async () => {
    const join = await post('/api/join', { name: '  Ann  ' });
    expect(join.status).toBe(200);
    expect(join.cookie).toMatch(/^live-stage-viewer=v-[0-9a-f-]{36}$/);
    const { claims } = decodeToken(join.body.token);
    expect(claims).toMatchObject({ room: 'live-stage', name: 'Ann' });
    expect(claims.sub).toBe(join.cookie.split('=')[1]);
    expect(claims.grants.publish).toBe(false);
    expect(join.body.state).toBe('audience');

    expect(await post('/api/token')).toMatchObject({ status: 404, body: { error: 'join first' } });
    expect((await post('/api/hand', { raised: true })).status).toBe(404);
    expect((await post('/api/leave-stage')).status).toBe(204);
  });

  test('host routes need the sign-in, and a wrong passcode is refused', async () => {
    for (const path of ['/api/host/stage', '/api/host/token', '/api/host/whip', '/api/host/bring', '/api/host/send-back']) {
      expect(await post(path, { viewer: 'v-00000000-0000-0000-0000-000000000000' })).toMatchObject({ status: 401, body: { error: 'sign in as the host' } });
    }
    expect(await post('/api/host/sign-in', { passcode: 'not the passcode' })).toMatchObject({ status: 401, body: { error: 'wrong passcode' } });
    // A cookie made up by the client is not a sign-in.
    expect((await post('/api/host/stage', undefined, `live-stage-host=${Math.floor(Date.now() / 1000) + 3600}.abc`)).status).toBe(401);
  });

  test('raise hand, the host brings the viewer on stage, and the next token can publish under a stage identity', async () => {
    const viewer = (await post('/api/join', { name: 'Bo' })).cookie;
    expect((await post('/api/hand', { raised: true }, viewer)).body).toEqual({ state: 'raised' });

    const signIn = await post('/api/host/sign-in', { passcode: PASSCODE });
    expect(signIn.status).toBe(204);
    const host = signIn.cookie;
    expect(host).toMatch(/^live-stage-host=\d+\.[\w-]+$/);

    const id = viewer.split('=')[1];
    const list = await post('/api/host/stage', undefined, host);
    expect(list.body.hands).toContainEqual({ id, name: 'Bo' });

    expect((await post('/api/host/bring', { viewer: 'host' }, host)).status).toBe(400);
    expect((await post('/api/host/bring', { viewer: id }, host)).status).toBe(204);
    expect(await post('/api/host/bring', { viewer: id }, host)).toMatchObject({ status: 409, body: { error: 'that hand is no longer up' } });
    expect((await post('/api/me', undefined, viewer)).body).toEqual({ state: 'stage' });

    const stageToken = await post('/api/token', undefined, viewer);
    const { claims } = decodeToken(stageToken.body.token);
    expect(claims.sub).toMatch(new RegExp(`^${id}\.stage-[0-9a-f]{8}$`));
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
    expect(claims.moderation).toBe(true);

    expect((await post('/api/host/stage', undefined, host)).body.stage).toEqual([{ id, name: 'Bo', identity: claims.sub }]);
  });

  test('the host gets the browser token and the OBS settings', async () => {
    const host = (await post('/api/host/sign-in', { passcode: PASSCODE })).cookie;
    expect(decodeToken((await post('/api/host/token', undefined, host)).body.token).claims.sub).toBe('host');
    const whip = await post('/api/host/whip', undefined, host);
    expect(whip.body).toMatchObject({ server: 'https://global.rtc.purpleume.com/whip', hours: 4 });
    expect(decodeToken(whip.body.token).claims.sub).toBe('studio');
    expect((await post('/api/host/sign-out', undefined, host)).cookie).toMatch(/^live-stage-host=$/);
  });
});
