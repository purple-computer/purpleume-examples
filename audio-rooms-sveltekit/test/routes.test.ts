// The form actions, the loads, the hook and the token endpoint, called the way
// SvelteKit calls them. Actions that call the REST API are checked up to the
// host check here: see rooms.test.ts for what they send. Nothing is sent to
// purpleUMe: tokens are signed locally with a made-up secret.
import { decodeToken } from '@purpleume/server';
import { describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' as string | undefined,
  UPSTASH_REDIS_REST_URL: undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined,
  KV_REST_API_URL: undefined,
  KV_REST_API_TOKEN: undefined,
}));
vi.mock('$app/env/private', () => env);

const home = await import('../src/routes/+page.server.ts');
const roomPage = await import('../src/routes/rooms/[id]/+page.server.ts');
const { POST: token } = await import('../src/routes/rooms/[id]/token/+server.ts');
const { GET: healthz } = await import('../src/routes/healthz/+server.ts');
const { handle } = await import('../src/hooks.server.ts');

type Any = never;

/** A visitor: a cookie jar with SvelteKit's get and set, and their locals as the hook sets them. */
function visitor() {
  const values = new Map<string, string>();
  const options = new Map<string, { httpOnly?: boolean }>();
  const cookies = {
    get: (name: string) => values.get(name),
    set: (name: string, value: string, opts: { httpOnly?: boolean }) => {
      values.set(name, value);
      options.set(name, opts);
    },
  };
  const event = (fields?: Record<string, string>, params: Record<string, string> = {}) => {
    const locals: { me?: unknown } = {};
    void handle({ event: { cookies, locals }, resolve: async () => new Response() } as Any);
    let request = new Request('http://localhost/', { method: 'POST' });
    if (fields) {
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) form.set(k, v);
      request = new Request('http://localhost/', { method: 'POST', body: form });
    }
    return { cookies, locals, params, request } as Any;
  };
  return { cookies, options, event };
}

/** Runs a handler; returns its status (thrown or returned) and value. */
async function run(fn: () => unknown): Promise<{ status: number; value: unknown }> {
  try {
    const value = await fn();
    if (value instanceof Response) return { status: value.status, value: await value.json() };
    return { status: (value as { status?: number } | undefined)?.status ?? 200, value };
  } catch (err) {
    return { status: (err as { status?: number }).status ?? 0, value: err };
  }
}

async function openRoom(topic: string) {
  const host = visitor();
  await home.actions.name!(host.event({ name: '  Hana  ' }));
  const { value } = await run(() => home.actions.create!(host.event({ topic })));
  const id = (value as { location: string }).location.replace('/rooms/', '');
  return { host, id };
}

describe('routes', () => {
  test('/healthz answers 200', async () => {
    expect((await healthz({} as Any)).status).toBe(200);
  });

  test('a name sets HTTP-only cookies; opening a room needs one and a topic', async () => {
    const v = visitor();
    expect((await run(() => home.actions.create!(v.event({ topic: 'Jazz' })))).status).toBe(401);
    expect((await run(() => home.actions.name!(v.event({ name: '' })))).status).toBe(400);
    expect(await home.actions.name!(v.event({ name: '  Hana  ' }))).toEqual({ name: 'Hana' });
    expect([...v.options.values()].every((o) => o.httpOnly)).toBe(true);
    expect((await run(() => home.actions.create!(v.event({ topic: '   ' })))).status).toBe(400);
    const created = await run(() => home.actions.create!(v.event({ topic: 'Friday jazz' })));
    expect(created.status).toBe(303);
    expect((created.value as { location: string }).location).toMatch(/^\/rooms\/friday-jazz-[0-9a-f]{10}$/);
  });

  test('tokens follow the role; the list shows the host; strangers cannot use the host actions', async () => {
    const { host, id } = await openRoom('Late talk');
    const hostToken = await run(() => token(host.event(undefined, { id })));
    const hc = decodeToken((hostToken.value as { token: string }).token).claims;
    expect((hostToken.value as { role: string }).role).toBe('host');
    expect(hc).toMatchObject({ room: id, name: 'Hana', maxResolution: 'audio', grants: { publish: true, sources: ['microphone'] } });

    const lee = visitor();
    expect((await run(() => token(lee.event(undefined, { id })))).status).toBe(401);
    await roomPage.actions.name!(lee.event({ name: 'Lee' }, { id }));
    const leeToken = await run(() => token(lee.event(undefined, { id })));
    const lc = decodeToken((leeToken.value as { token: string }).token).claims;
    expect((leeToken.value as { role: string }).role).toBe('listener');
    expect(lc).toMatchObject({ room: id, name: 'Lee', grants: { publish: false } });
    expect(lc.sub).not.toBe(hc.sub);

    const page = (await roomPage.load(lee.event(undefined, { id }))) as { room: unknown; me: unknown };
    expect(page.room).toMatchObject({ topic: 'Late talk', host: hc.sub, hostName: 'Hana' });
    expect(page.me).toMatchObject({ identity: lc.sub, role: 'listener' });

    // A listener cannot invite, mute, move, remove or end.
    for (const action of ['invite', 'mute', 'unmute', 'audience', 'remove', 'end'] as const) {
      expect((await run(() => roomPage.actions[action]!(lee.event({ identity: lc.sub }, { id })))).status).toBe(403);
    }
    // The host must name someone else.
    expect((await run(() => roomPage.actions.invite!(host.event({}, { id })))).status).toBe(400);
    expect((await run(() => roomPage.actions.invite!(host.event({ identity: hc.sub }, { id })))).status).toBe(400);

    const list = (await home.load(lee.event())) as { rooms: unknown[] };
    expect(list.rooms).toContainEqual({ id, topic: 'Late talk', speakers: ['Hana'] });
  });

  test('unknown rooms', async () => {
    const v = visitor();
    await home.actions.name!(v.event({ name: 'Ana' }));
    expect((await run(() => token(v.event(undefined, { id: 'nope-0123456789' })))).status).toBe(404);
    expect((await run(() => token(v.event(undefined, { id: '../x' })))).status).toBe(404);
    expect(((await roomPage.load(v.event(undefined, { id: 'nope-0123456789' }))) as { room: unknown }).room).toBeNull();
  });
});
