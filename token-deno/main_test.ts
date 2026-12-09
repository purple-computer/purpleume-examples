// The routes, called through the handler without opening a port.
import { assert, assertEquals, assertMatch, assertStringIncludes } from '@std/assert';

import { createHandler } from './main.ts';
import type { Config } from './main.ts';
import vectors from './testdata/token_vectors.json' with { type: 'json' };

const PASSCODE = 'correct horse battery';
const config: Config = { secret: vectors.vectors[0].secret, passcode: PASSCODE, mode: 'local' };
const page = await Deno.readTextFile(new URL('./public/index.html', import.meta.url));
const base = 'http://localhost';

const postJson = (body: unknown, cookie?: string): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});
const claimsOf = (token: string) => JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));

async function signIn(handler: (r: Request) => Promise<Response>, room = 'lobby'): Promise<string> {
  const res = await handler(new Request(`${base}/api/session`, postJson({ room, name: 'Aiko', passcode: PASSCODE })));
  assertEquals(res.status, 200);
  const cookie = res.headers.get('set-cookie')!;
  assertMatch(cookie, /HttpOnly; SameSite=Strict/);
  return cookie.split(';')[0];
}

Deno.test('answers /healthz and serves the page without the secret', async () => {
  const handler = createHandler(config, page);
  assertEquals(await (await handler(new Request(`${base}/healthz`))).text(), 'ok');
  const html = await (await handler(new Request(`${base}/`))).text();
  assertStringIncludes(html, '@purpleume/rtc@0.1.0-beta.4');
  assert(!html.includes('pum_sk_'));
});

Deno.test('says what is missing when the settings are empty', async () => {
  const handler = createHandler({ secret: '', passcode: '', mode: 'local' }, page);
  assertEquals((await handler(new Request(`${base}/healthz`))).status, 200);
  const res = await handler(new Request(`${base}/api/token`, postJson({})));
  assertEquals(res.status, 500);
  assertStringIncludes((await res.json()).error, 'PURPLEUME_API_SECRET');
  const short = createHandler({ ...config, passcode: 'short' }, page);
  assertStringIncludes((await (await short(new Request(`${base}/api/token`, postJson({})))).json()).error, 'ROOM_PASSCODE');
});

Deno.test('refuses a token without a session, a wrong passcode and a bad room', async () => {
  const handler = createHandler(config, page);
  assertEquals((await handler(new Request(`${base}/api/token`, postJson({})))).status, 401);
  assertEquals(
    (await handler(new Request(`${base}/api/session`, postJson({ room: 'lobby', name: 'A', passcode: 'wrong passcode!' })))).status,
    401,
  );
  assertEquals(
    (await handler(new Request(`${base}/api/session`, postJson({ room: 'no spaces', name: 'A', passcode: PASSCODE })))).status,
    400,
  );
  assertEquals((await handler(new Request(`${base}/api/session`, { method: 'POST', body: 'room=lobby' }))).status, 400);
});

Deno.test('refuses a cookie that was changed, and a request that is not JSON', async () => {
  const handler = createHandler(config, page);
  const cookie = await signIn(handler);
  const [body, mac] = cookie.slice('session='.length).split('.');
  const forged = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
  forged.room = 'someone-elses-room';
  const forgedBody = btoa(JSON.stringify(forged)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assertEquals((await handler(new Request(`${base}/api/token`, postJson({}, `session=${forgedBody}.${mac}`)))).status, 401);
  const form = await handler(
    new Request(`${base}/api/token`, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' } }),
  );
  assertEquals(form.status, 415);
});

Deno.test('mints a token for the room and identity of the session only', async () => {
  const handler = createHandler(config, page);
  const cookie = await signIn(handler, 'standup');
  // The body cannot choose the room or the identity.
  const res = await handler(new Request(`${base}/api/token`, postJson({ room: 'other', identity: 'admin' }, cookie)));
  assertEquals(res.status, 200);
  const out = await res.json();
  const claims = claimsOf(out.token);
  assertEquals(claims.room, 'standup');
  assertEquals(claims.sub, out.identity);
  assertMatch(out.identity, /^guest-[0-9a-f]{8}$/);
  assertEquals(claims.name, 'Aiko');
  assertEquals(claims.exp - claims.iat, 600);
  assertEquals(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
});

Deno.test('REST mode calls POST /v1/tokens with the secret as Bearer', async () => {
  const handler = createHandler({ ...config, mode: 'rest' }, page);
  const cookie = await signIn(handler);
  const realFetch = globalThis.fetch;
  const seen: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  let answer = new Response(JSON.stringify({ token: 'from-rest' }), { status: 201 });
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    seen.push({ url: req.url, auth: req.headers.get('authorization'), body: await req.json() });
    return answer;
  };
  try {
    const res = await handler(new Request(`${base}/api/token`, postJson({}, cookie)));
    assertEquals((await res.json()).token, 'from-rest');
    assertEquals(seen[0].url, 'https://api.purpleume.com/v1/tokens');
    assertEquals(seen[0].auth, `Bearer ${config.secret}`);
    assertEquals(seen[0].body.room, 'lobby');
    assertEquals(seen[0].body.ttl, 600);

    answer = new Response(JSON.stringify({ error: { code: 'rate_limited' } }), { status: 429 });
    const failed = await handler(new Request(`${base}/api/token`, postJson({}, cookie)));
    assertEquals(failed.status, 502);
    assertStringIncludes((await failed.json()).error, '429: rate_limited');
  } finally {
    globalThis.fetch = realFetch;
  }
});
