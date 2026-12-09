// The server through a real Bun.serve on a free port, with a made-up API key secret.
import { afterAll, describe, expect, it } from 'bun:test';
import { decodeToken, signWebhook } from '@purpleume/server';

import { startServer } from '../server.ts';

const API_SECRET = `pum_sk_01ARZ3NDEKTSV4RRFFQ69G5FAV_${'A'.repeat(43)}`;
const WEBHOOK_SECRET = 'whsec_test_secret_for_the_tests';
const PASSCODE = 'correct horse battery';
const server = startServer({ apiSecret: API_SECRET, passcode: PASSCODE, webhookSecret: WEBHOOK_SECRET }, 0);
const empty = startServer({ apiSecret: '', passcode: '', webhookSecret: '' }, 0);
afterAll(() => {
  server.stop(true);
  empty.stop(true);
});

const call = (path: string, init?: RequestInit, s: { url: URL } = server) => fetch(new URL(path, s.url), init);
const postJson = (body: unknown, cookie?: string): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});
async function signIn(room = 'lobby'): Promise<string> {
  const res = await call('/api/session', postJson({ room, name: 'Aiko', passcode: PASSCODE }));
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie')!;
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Strict/i);
  return cookie.split(';')[0]!;
}

describe('page and tokens', () => {
  it('answers /healthz and serves the page bundled with the SDK, without the secret', async () => {
    expect(await (await call('/healthz')).text()).toBe('ok');
    const html = await (await call('/')).text();
    expect(html).toContain('id="sign-in"');
    const src = /<script[^>]+src="([^"]+\.js)"/.exec(html)?.[1];
    expect(src).toBeDefined();
    const js = await (await call(src!)).text();
    expect(js).toContain('/api/token');
    expect(js).not.toContain('pum_sk_');
  });

  it('says what is missing when the settings are empty', async () => {
    expect((await call('/healthz', undefined, empty)).status).toBe(200);
    const res = await call('/api/token', postJson({}), empty);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain('PURPLEUME_API_SECRET');
  });

  it('refuses a token without a session, a wrong passcode, a bad room and a form post', async () => {
    expect((await call('/api/token', postJson({}))).status).toBe(401);
    expect((await call('/api/session', postJson({ room: 'lobby', name: 'A', passcode: 'wrong passcode!' }))).status).toBe(401);
    expect((await call('/api/session', postJson({ room: 'no spaces', name: 'A', passcode: PASSCODE }))).status).toBe(400);
    const cookie = await signIn();
    const form = await call('/api/token', { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' } });
    expect(form.status).toBe(415);
  });

  it('refuses a cookie that was changed', async () => {
    const cookie = await signIn();
    const [body, mac] = cookie.slice('session='.length).split('.');
    const forged = JSON.parse(Buffer.from(body!, 'base64url').toString());
    forged.room = 'someone-elses-room';
    const res = await call('/api/token', postJson({}, `session=${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${mac}`));
    expect(res.status).toBe(401);
  });

  it('mints a token for the room and identity of the session only', async () => {
    const cookie = await signIn('standup');
    const res = await call('/api/token', postJson({ room: 'other', identity: 'admin' }, cookie));
    expect(res.status).toBe(200);
    const out = await res.json();
    const { header, claims } = decodeToken(out.token);
    expect(header.alg).toBe('EdDSA');
    expect(claims.room).toBe('standup');
    expect(claims.sub).toBe(out.identity);
    expect(out.identity).toMatch(/^guest-[0-9a-f]{8}$/);
    expect(claims.name).toBe('Aiko');
    expect(claims.exp - claims.iat).toBe(600);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  });
});

describe('webhooks', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const event = (type: string) =>
    JSON.stringify({ id: `evt_${crypto.randomUUID()}`, type, created: now(), region: 'global', project: 'prj_test', apiVersion: '2026-11-01', data: { room: { name: 'lobby', sid: 'RM_1' }, usage: { durationSeconds: 60, participantMinutes: 2 } } });
  const deliver = (body: string, signature: string) =>
    call('/api/webhooks', { method: 'POST', headers: { 'content-type': 'application/json', 'purpleume-signature': signature }, body });

  it('accepts a signed delivery once and answers a repeat with 200', async () => {
    const body = event('room.finished');
    const first = await deliver(body, signWebhook(body, WEBHOOK_SECRET, now()));
    expect([first.status, await first.text()]).toEqual([200, 'ok']);
    const again = await deliver(body, signWebhook(body, WEBHOOK_SECRET, now()));
    expect([again.status, await again.text()]).toEqual([200, 'duplicate']);
  });

  it('refuses a wrong secret, a changed body and an old timestamp', async () => {
    const body = event('room.started');
    expect((await deliver(body, signWebhook(body, 'whsec_someone_else', now()))).status).toBe(400);
    expect((await deliver(`${body} `, signWebhook(body, WEBHOOK_SECRET, now()))).status).toBe(400);
    expect((await deliver(body, signWebhook(body, WEBHOOK_SECRET, now() - 600))).status).toBe(400);
    // The refused deliveries were not recorded: the correct one is still new.
    expect(await (await deliver(body, signWebhook(body, WEBHOOK_SECRET, now()))).text()).toBe('ok');
  });

  it('answers 500 without the webhook secret', async () => {
    const body = event('room.started');
    expect((await call('/api/webhooks', { method: 'POST', body, headers: { 'purpleume-signature': signWebhook(body, 'x', now()) } }, empty)).status).toBe(500);
  });
});
