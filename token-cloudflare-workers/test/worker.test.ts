// The Worker's routes, called through its fetch handler inside workerd.
import { env, exports } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import worker from '../src/index';
import type { Env } from '../src/index';

const PASSCODE = 'correct horse battery';
const base = 'http://example.com';
const call = (path: string, init?: RequestInit, override: Partial<Env> = {}) =>
  worker.fetch(new Request(`${base}${path}`, init) as Request<unknown, IncomingRequestCfProperties>, { ...(env as unknown as Env), ...override });
const postJson = (path: string, body: unknown, cookie?: string) =>
  ({ method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }) as RequestInit;

async function signIn(room = 'lobby'): Promise<string> {
  const res = await call('/api/session', postJson('/api/session', { room, name: 'Aiko', passcode: PASSCODE }));
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie')!;
  expect(cookie).toMatch(/HttpOnly; SameSite=Strict/);
  return cookie.split(';')[0]!;
}
const claimsOf = (token: string) => JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')));

afterEach(() => vi.restoreAllMocks());

describe('the Worker', () => {
  it('answers /healthz and serves the page from static assets', async () => {
    expect(await (await exports.default.fetch(`${base}/healthz`)).text()).toBe('ok');
    const page = await exports.default.fetch(`${base}/`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('@purpleume/rtc@0.1.0-beta.4');
    expect(html).not.toContain('pum_sk_');
  });

  it('refuses a token without a session', async () => {
    const res = await call('/api/token', postJson('/api/token', {}));
    expect(res.status).toBe(401);
  });

  it('refuses a wrong passcode and a bad room', async () => {
    expect((await call('/api/session', postJson('/api/session', { room: 'lobby', name: 'A', passcode: 'wrong passcode!' }))).status).toBe(401);
    expect((await call('/api/session', postJson('/api/session', { room: 'no spaces', name: 'A', passcode: PASSCODE }))).status).toBe(400);
    expect((await call('/api/session', { method: 'POST', body: 'room=lobby' })).status).toBe(400);
  });

  it('refuses a cookie that was changed', async () => {
    const cookie = await signIn();
    const [body, mac] = cookie.slice('session='.length).split('.');
    const forged = JSON.parse(atob(body!.replace(/-/g, '+').replace(/_/g, '/')));
    forged.room = 'someone-elses-room';
    const forgedBody = btoa(JSON.stringify(forged)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const res = await call('/api/token', postJson('/api/token', {}, `session=${forgedBody}.${mac}`));
    expect(res.status).toBe(401);
  });

  it('refuses a token request that is not JSON (a cross-site form)', async () => {
    const cookie = await signIn();
    const res = await call('/api/token', { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' } });
    expect(res.status).toBe(415);
  });

  it('signs a token for the room and identity of the session', async () => {
    const cookie = await signIn('standup');
    const res = await call('/api/token', postJson('/api/token', { room: 'another-room' }, cookie));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string; room: string; identity: string };
    expect(body.room).toBe('standup'); // the body cannot pick the room
    const claims = claimsOf(body.token);
    expect(claims).toMatchObject({ room: 'standup', sub: body.identity, name: 'Aiko', region: 'global' });
    expect(claims.sub).toMatch(/^guest-[0-9a-f]{8}$/);
    expect(claims.exp - claims.iat).toBe(600);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  });

  it('asks POST /v1/tokens in rest mode', async () => {
    const cookie = await signIn('standup');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ token: 'tok-from-rest', expiresAt: '2026-12-09T00:10:00Z', region: 'global' }), { status: 201 }),
    );
    const res = await call('/api/token', postJson('/api/token', {}, cookie), { TOKEN_MODE: 'rest' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { token: string }).token).toBe('tok-from-rest');
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toBe('https://api.purpleume.com/v1/tokens');
    expect((init!.headers as Record<string, string>).authorization).toBe(`Bearer ${(env as unknown as Env).PURPLEUME_API_SECRET}`);
    expect(JSON.parse(init!.body as string)).toMatchObject({ room: 'standup', ttl: 600, grants: { sources: ['camera', 'microphone'] } });
  });

  it('answers 502 when POST /v1/tokens fails', async () => {
    const cookie = await signIn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'no' } }), { status: 401 }),
    );
    const res = await call('/api/token', postJson('/api/token', {}, cookie), { TOKEN_MODE: 'rest' });
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain('401: unauthorized');
  });

  it('says what is missing when the secrets are not set', async () => {
    const res = await call('/api/token', postJson('/api/token', {}), { PURPLEUME_API_SECRET: '' });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toContain('PURPLEUME_API_SECRET');
    const short = await call('/api/token', postJson('/api/token', {}), { ROOM_PASSCODE: 'short' });
    expect(((await short.json()) as { error: string }).error).toContain('ROOM_PASSCODE');
  });
});
