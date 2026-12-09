// The endpoints, the host page's load and its form actions, called the way
// SvelteKit calls them. Nothing is sent to purpleUMe: tokens are signed
// locally with a made-up secret, and the REST API is not called here
// (send-back is in stage.test.ts).
import { decodeToken } from '@purpleume/server';
import { describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' as string | undefined,
  HOST_PASSCODE: 'e2e passcode of the host' as string | undefined,
  ROOM_NAME: undefined,
  UPSTASH_REDIS_REST_URL: undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined,
  KV_REST_API_URL: undefined,
  KV_REST_API_TOKEN: undefined,
}));
vi.mock('$app/env/private', () => env);

const routes = {
  join: await import('../src/routes/api/join/+server.ts'),
  token: await import('../src/routes/api/token/+server.ts'),
  me: await import('../src/routes/api/me/+server.ts'),
  hand: await import('../src/routes/api/hand/+server.ts'),
  leaveStage: await import('../src/routes/api/leave-stage/+server.ts'),
  hostStage: await import('../src/routes/api/host/stage/+server.ts'),
  hostToken: await import('../src/routes/api/host/token/+server.ts'),
  whip: await import('../src/routes/api/host/whip/+server.ts'),
  bring: await import('../src/routes/api/host/bring/+server.ts'),
  sendBack: await import('../src/routes/api/host/send-back/+server.ts'),
};
const hostPage = await import('../src/routes/host/+page.server.ts');
const { GET: healthz } = await import('../src/routes/healthz/+server.ts');

type Any = never;

/** A browser: its cookies, kept between requests like SvelteKit's `cookies`. */
function browser() {
  const values = new Map<string, string>();
  const cookies = {
    get: (name: string) => values.get(name),
    set: (name: string, value: string) => void values.set(name, value),
    delete: (name: string) => void values.delete(name),
  };
  /** POST to an endpoint. Returns the status and the JSON body (null for 204). */
  async function post(route: { POST: (e: Any) => unknown }, body?: unknown) {
    const request = new Request('http://localhost/api', {
      method: 'POST',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const res = (await route.POST({ request, cookies, getClientAddress: () => '127.0.0.1' } as Any)) as Response;
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  /** Submits a form to one of the host page's actions. */
  async function action(name: 'signIn' | 'signOut', fields: Record<string, string> = {}) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    const request = new Request('http://localhost/host', { method: 'POST', body: form });
    return (await hostPage.actions[name]!({ request, cookies, getClientAddress: () => '127.0.0.1' } as Any)) as { status?: number; data?: { error: string } } | undefined;
  }
  const load = () => hostPage.load({ cookies } as Any) as { signedIn: boolean; problem: string };
  return { values, post, action, load };
}

const SOMEONE = 'v-00000000-0000-0000-0000-000000000000';

describe('viewers', () => {
  test('the health check answers without purpleUMe', async () => {
    expect((await healthz({} as Any)).status).toBe(200);
  });

  test('a new viewer gets a cookie and a view-only token; without the cookie there is no token', async () => {
    const ann = browser();
    const join = await ann.post(routes.join, { name: '  Ann  ' });
    expect(join.status).toBe(200);
    const id = ann.values.get('live-stage-viewer')!;
    expect(id).toMatch(/^v-[0-9a-f-]{36}$/);
    const { claims } = decodeToken(join.body.token);
    expect(claims).toMatchObject({ room: 'live-stage', name: 'Ann', sub: id });
    expect(claims.grants?.publish).toBe(false);
    expect(join.body.state).toBe('audience');

    const stranger = browser();
    expect(await stranger.post(routes.token)).toEqual({ status: 404, body: { error: 'join first' } });
    expect((await stranger.post(routes.hand, { raised: true })).status).toBe(404);
    expect((await stranger.post(routes.leaveStage)).status).toBe(204);
  });
});

describe('the host', () => {
  test('host endpoints need the sign-in, and a wrong passcode is refused', async () => {
    const b = browser();
    for (const route of [routes.hostStage, routes.hostToken, routes.whip, routes.bring, routes.sendBack]) {
      expect(await b.post(route, { viewer: SOMEONE })).toEqual({ status: 401, body: { error: 'sign in as the host' } });
    }
    expect(b.load()).toEqual({ signedIn: false, problem: '' });
    expect(await b.action('signIn', { passcode: 'not the passcode' })).toMatchObject({ status: 401, data: { error: 'wrong passcode' } });
    // A cookie made up by the client is not a sign-in.
    b.values.set('live-stage-host', `${Math.floor(Date.now() / 1000) + 3600}.abc`);
    expect((await b.post(routes.hostStage)).status).toBe(401);
  });

  test('a missing or short passcode setting is said on the page', () => {
    env.HOST_PASSCODE = 'short';
    const { problem } = browser().load();
    env.HOST_PASSCODE = 'e2e passcode of the host';
    expect(problem).toMatch(/at least 12 characters/);
  });

  test('raise hand, the host brings the viewer on stage, and the next token can publish under a stage identity', async () => {
    const bo = browser();
    await bo.post(routes.join, { name: 'Bo' });
    expect((await bo.post(routes.hand, { raised: true })).body).toEqual({ state: 'raised' });
    const id = bo.values.get('live-stage-viewer')!;

    const host = browser();
    expect(await host.action('signIn', { passcode: env.HOST_PASSCODE! })).toBeUndefined();
    expect(host.values.get('live-stage-host')).toMatch(/^\d+\.[\w-]+$/);
    expect(host.load().signedIn).toBe(true);

    expect((await host.post(routes.hostStage)).body.hands).toContainEqual({ id, name: 'Bo' });
    expect((await host.post(routes.bring, { viewer: 'host' })).status).toBe(400);
    expect((await host.post(routes.bring, { viewer: id })).status).toBe(204);
    expect(await host.post(routes.bring, { viewer: id })).toEqual({ status: 409, body: { error: 'that hand is no longer up' } });
    expect((await bo.post(routes.me)).body).toEqual({ state: 'stage' });

    const { claims } = decodeToken((await bo.post(routes.token)).body.token);
    expect(claims.sub).toMatch(new RegExp(`^${id}\\.stage-[0-9a-f]{8}$`));
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
    expect(claims.moderation).toBe(true);
    expect((await host.post(routes.hostStage)).body.stage).toEqual([{ id, name: 'Bo', identity: claims.sub }]);
  });

  test('the host gets the browser token and the OBS settings, and signs out', async () => {
    const host = browser();
    await host.action('signIn', { passcode: env.HOST_PASSCODE! });
    expect(decodeToken((await host.post(routes.hostToken)).body.token).claims.sub).toBe('host');
    const whip = await host.post(routes.whip);
    expect(whip.body).toMatchObject({ server: 'https://global.rtc.purpleume.com/whip', hours: 4 });
    expect(decodeToken(whip.body.token).claims.sub).toBe('studio');
    await host.action('signOut');
    expect(host.values.has('live-stage-host')).toBe(false);
    expect(host.load().signedIn).toBe(false);
  });

  test('without the API secret the endpoints say what to set', async () => {
    env.PURPLEUME_API_SECRET = undefined;
    const res = await browser().post(routes.join, { name: 'x' });
    env.PURPLEUME_API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
    expect(res).toEqual({ status: 500, body: { error: 'Set PURPLEUME_API_SECRET (see .env.example).' } });
  });
});
