// The routes over HTTP, on a built copy of the application. Nothing leaves
// this computer: Stripe is the stand-in in fake-stripe.ts, tokens are signed
// locally with a made-up secret, and the webhooks are signed here the way
// purpleUMe and Stripe sign them.
import { fileURLToPath } from 'node:url';
import { decodeToken, signWebhook } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import Stripe from 'stripe';
import { afterAll, describe, expect, test } from 'vitest';

import { startFakeStripe } from './fake-stripe';

// Made-up secrets, in the shape of real ones.
const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const PURPLEUME_WEBHOOK_SECRET = 'whsec_' + 'purpleume'.repeat(4);
const STRIPE_WEBHOOK_SECRET = 'whsec_' + 'stripe'.repeat(6);
const PASSCODE = 'reader passcode for tests';
const CRON_SECRET = 'cron secret for the tests';

describe('routes', async () => {
  const stripe = await startFakeStripe();
  afterAll(() => stripe.close());

  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: {
      runtimeConfig: {
        purpleumeApiSecret: API_SECRET,
        purpleumeWebhookSecret: PURPLEUME_WEBHOOK_SECRET,
        consultantPasscode: PASSCODE,
        pricePerMinute: '150',
        currency: 'usd',
        stripeSecretKey: 'sk_test_123',
        stripeWebhookSecret: STRIPE_WEBHOOK_SECRET,
        stripeApiBase: stripe.base,
        cronSecret: CRON_SECRET,
      },
    },
  });

  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;

  let reader = '';
  let client = '';
  let readingId = '';

  test('the start page, the health check and the status answer', async () => {
    expect(await $fetch('/healthz')).toBe('ok');
    expect(await $fetch('/')).toContain('Video reading');
    expect(await $fetch('/api/status')).toEqual({ readerAvailable: false, pricePerMinute: 150, currency: 'usd', choices: [10, 20, 30] });
    expect((await send('POST', '/api/readings', { name: 'Ana', minutes: 10 })).status).toBe(409);
  });

  test('only the passcode signs the reader in, and only the reader sees the list', async () => {
    expect((await send('POST', '/api/reader/session', { passcode: 'wrong' })).status).toBe(401);
    expect((await send('GET', '/api/reader/readings')).status).toBe(401);
    const res = await send('POST', '/api/reader/session', { passcode: PASSCODE });
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    reader = cookieOf(res);
    expect(await (await send('POST', '/api/reader/availability', { available: true }, { cookie: reader })).json()).toEqual({ available: true });
    expect((await $fetch<{ readerAvailable: boolean }>('/api/status')).readerAvailable).toBe(true);
  });

  test('a reading starts a manual-capture Checkout Session, and a token waits for the Stripe webhook', async () => {
    expect((await send('POST', '/api/readings', { name: 'Ana', minutes: 7 })).status).toBe(400);
    const res = await send('POST', '/api/readings', { name: 'Ana', minutes: 10 });
    expect(res.status).toBe(201);
    client = cookieOf(res);
    const body = await res.json();
    readingId = body.readingId;
    expect(body.checkoutUrl).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    const checkout = stripe.calls.find((c) => c.path === '/v1/checkout/sessions')!;
    expect(checkout.form.get('payment_intent_data[capture_method]')).toBe('manual');
    expect(checkout.form.get('line_items[0][quantity]')).toBe('10');
    expect(checkout.form.get('line_items[0][price_data][unit_amount]')).toBe('150');

    const token = await send('POST', `/api/readings/${readingId}/token?as=client`, undefined, { cookie: client });
    expect(token.status).toBe(403);
    expect(await token.json()).toEqual({ error: 'not_authorized' });
    // Without the client's cookie, the reading is not there.
    expect((await send('GET', `/api/readings/${readingId}?as=client`)).status).toBe(404);
  });

  test('a signed Stripe webhook authorizes the reading; then each side gets a token for its room', async () => {
    const event = JSON.stringify({
      id: 'evt_hold_1',
      object: 'event',
      type: 'payment_intent.amount_capturable_updated',
      created: 1,
      data: { object: { id: 'pi_test_1', object: 'payment_intent', status: 'requires_capture', amount: 1500, amount_capturable: 1500, currency: 'usd', metadata: { readingId } } },
    });
    expect((await send('POST', '/api/webhooks/stripe', event, { 'stripe-signature': 't=1,v1=00' })).status).toBe(400);
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: event, secret: STRIPE_WEBHOOK_SECRET });
    expect((await send('POST', '/api/webhooks/stripe', event, { 'stripe-signature': signature })).status).toBe(200);

    for (const [role, cookie] of [['client', client], ['reader', reader]] as const) {
      const res = await send('POST', `/api/readings/${readingId}/token?as=${role}`, undefined, { cookie });
      const { claims } = decodeToken((await res.json()).token);
      expect(claims.room).toBe(`reading-${readingId}`);
      expect(claims.sub).toBe(role);
    }
    // The client's cookie does not open the reader's side.
    expect((await send('POST', `/api/readings/${readingId}/token?as=reader`, undefined, { cookie: client })).status).toBe(404);
  });

  test('participant webhooks count the minutes, and the sweep ends the reading and captures them', async () => {
    const now = Math.floor(Date.now() / 1000);
    let n = 0;
    const deliver = (type: string, identity: string, at: number, extra: object = {}) => {
      const body = JSON.stringify({
        id: `evt_${String(++n).padStart(26, '0')}`,
        type,
        created: at,
        region: 'global',
        project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
        apiVersion: '2026-11-15',
        data: { room: { name: `reading-${readingId}`, sid: 'rm_1' }, participant: { sid: `pa_${identity}`, identity, name: identity }, ...extra },
      });
      return send('POST', '/api/webhooks/purpleume', body, { 'purpleume-signature': signWebhook(body, PURPLEUME_WEBHOOK_SECRET, now) });
    };
    expect((await send('POST', '/api/webhooks/purpleume', '{}', { 'purpleume-signature': 't=1,v1=00' })).status).toBe(400);
    // Both together for five minutes, from ten minutes ago to five minutes ago.
    expect((await deliver('participant.joined', 'client', now - 600)).status).toBe(200);
    expect((await deliver('participant.joined', 'reader', now - 600)).status).toBe(200);
    expect((await deliver('participant.left', 'client', now - 300, { reason: 'left', durationSeconds: 300 })).status).toBe(200);
    expect((await deliver('participant.left', 'reader', now - 300, { reason: 'left', durationSeconds: 300 })).status).toBe(200);
    const view = await (await send('GET', `/api/readings/${readingId}?as=client`, undefined, { cookie: client })).json();
    expect(view.togetherSeconds).toBe(300);
    expect(view.minutesSoFar).toBe(5);

    expect((await send('GET', '/api/cron/sweep')).status).toBe(401);
    const cron = { authorization: `Bearer ${CRON_SECRET}` };
    // The room has been empty for over two minutes: the first sweep ends the
    // reading, the next one charges it. A page's request may get there first.
    for (let i = 0; i < 2; i++) await send('GET', '/api/cron/sweep', undefined, cron);
    const done = await (await send('GET', `/api/readings/${readingId}?as=client`, undefined, { cookie: client })).json();
    expect(done).toMatchObject({ status: 'charged', ended: true, endReason: 'empty', billedMinutes: 5, amount: 750 });
    const capture = stripe.calls.find((c) => c.path === '/v1/payment_intents/pi_test_1/capture')!;
    expect(capture.form.get('amount_to_capture')).toBe('750');
    // An ended reading gets no token.
    expect((await send('POST', `/api/readings/${readingId}/token?as=client`, undefined, { cookie: client })).status).toBe(409);
  });
});
