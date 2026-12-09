// The routes, through a real Bun.serve on a free port.
import { afterAll, afterEach, describe, expect, it, spyOn } from 'bun:test';

import { startServer } from '../server.ts';
import vectors from '../testdata/token_vectors.json';

const PASSCODE = 'correct horse battery';
const secret = vectors.vectors[0]!.secret;
const local = startServer({ secret, passcode: PASSCODE, mode: 'local' }, 0);
const rest = startServer({ secret, passcode: PASSCODE, mode: 'rest' }, 0);
const empty = startServer({ secret: '', passcode: '', mode: 'local' }, 0);
afterAll(() => {
  for (const s of [local, rest, empty]) s.stop(true);
});

const realFetch = globalThis.fetch;
const call = (server: { url: URL }, path: string, init?: RequestInit) => realFetch(new URL(path, server.url), init);
const postJson = (body: unknown, cookie?: string): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});
const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());

async function signIn(server: { url: URL }, room = 'lobby'): Promise<string> {
  const res = await call(server, '/api/session', postJson({ room, name: 'Aiko', passcode: PASSCODE }));
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie')!;
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Strict/i);
  return cookie.split(';')[0]!;
}

describe('the server', () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('answers /healthz and serves the bundled page without the secret', async () => {
    expect(await (await call(local, '/healthz')).text()).toBe('ok');
    const html = await (await call(local, '/')).text();
    expect(html).toContain('id="sign-in"');
    expect(html).not.toContain(secret);
    // The page's script is a bundle that Bun built from app.ts and @purpleume/rtc.
    const src = /<script[^>]+src="([^"]+\.js)"/.exec(html)?.[1];
    expect(src).toBeDefined();
    const js = await (await call(local, src!)).text();
    expect(js).toContain('/api/token');
    expect(js).not.toContain('pum_sk_');
  });

  it('says what is missing when the settings are empty', async () => {
    expect((await call(empty, '/healthz')).status).toBe(200);
    const res = await call(empty, '/api/token', postJson({}));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain('PURPLEUME_API_SECRET');
  });

  it('refuses a token without a session, a wrong passcode and a bad room', async () => {
    expect((await call(local, '/api/token', postJson({}))).status).toBe(401);
    expect((await call(local, '/api/session', postJson({ room: 'lobby', name: 'A', passcode: 'wrong passcode!' }))).status).toBe(401);
    expect((await call(local, '/api/session', postJson({ room: 'no spaces', name: 'A', passcode: PASSCODE }))).status).toBe(400);
    expect((await call(local, '/api/session', { method: 'POST', body: 'room=lobby' })).status).toBe(400);
  });

  it('refuses a cookie that was changed, and a request that is not JSON', async () => {
    const cookie = await signIn(local);
    const [body, mac] = cookie.slice('session='.length).split('.');
    const forged = JSON.parse(Buffer.from(body!, 'base64url').toString());
    forged.room = 'someone-elses-room';
    const forgedBody = Buffer.from(JSON.stringify(forged)).toString('base64url');
    expect((await call(local, '/api/token', postJson({}, `session=${forgedBody}.${mac}`))).status).toBe(401);
    const form = await call(local, '/api/token', { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' } });
    expect(form.status).toBe(415);
  });

  it('mints a token for the room and identity of the session only', async () => {
    const cookie = await signIn(local, 'standup');
    // The body cannot choose the room or the identity.
    const res = await call(local, '/api/token', postJson({ room: 'other', identity: 'admin' }, cookie));
    expect(res.status).toBe(200);
    const out = await res.json();
    const claims = claimsOf(out.token);
    expect(claims.room).toBe('standup');
    expect(claims.sub).toBe(out.identity);
    expect(out.identity).toMatch(/^guest-[0-9a-f]{8}$/);
    expect(claims.name).toBe('Aiko');
    expect(claims.exp - claims.iat).toBe(600);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  });

  it('REST mode calls POST /v1/tokens with the secret as Bearer, and turns an error into 502', async () => {
    const cookie = await signIn(rest);
    const seen: Request[] = [];
    let answer = Response.json({ token: 'from-rest' }, { status: 201 });
    const spy = spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      if (!req.url.startsWith('https://api.purpleume.com/')) return realFetch(req);
      seen.push(req);
      return answer;
    }) as typeof fetch);
    try {
      const res = await call(rest, '/api/token', postJson({}, cookie));
      expect((await res.json()).token).toBe('from-rest');
      expect(seen[0]!.url).toBe('https://api.purpleume.com/v1/tokens');
      expect(seen[0]!.headers.get('authorization')).toBe(`Bearer ${secret}`);
      expect(await seen[0]!.json()).toMatchObject({ room: 'lobby', ttl: 600 });

      answer = Response.json({ error: { code: 'rate_limited' } }, { status: 429 });
      const failed = await call(rest, '/api/token', postJson({}, cookie));
      expect(failed.status).toBe(502);
      expect((await failed.json()).error).toContain('429: rate_limited');
    } finally {
      spy.mockRestore();
    }
  });
});
