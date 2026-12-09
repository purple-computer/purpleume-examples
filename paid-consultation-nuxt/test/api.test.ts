// The API routes over HTTP, on a built copy of the application. Stripe and
// purpleUMe are not called: no route here needs them.
import { fileURLToPath } from 'node:url';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import Stripe from 'stripe';
import { describe, expect, test } from 'vitest';

import { API_SECRET, PASSCODE, STRIPE_WEBHOOK_SECRET } from './secrets';

describe('API routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    // No STRIPE_SECRET_KEY: booking answers 500 before it holds a slot.
    nuxtConfig: { runtimeConfig: { purpleumeApiSecret: API_SECRET, consultantPasscode: PASSCODE, stripeWebhookSecret: STRIPE_WEBHOOK_SECRET } },
  });

  async function call(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
    const res = await fetch(path, {
      method: init.method ?? 'GET',
      headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await res.text();
    const cookie = res.headers.get('set-cookie')?.split(';')[0];
    return { status: res.status, body: text ? JSON.parse(text) : null, cookie };
  }

  test('the pages and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Book a video consultation');
    expect(await $fetch('/consultant')).toContain('Passcode');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('the consultant signs in with the passcode only, and only then publishes slots', async () => {
    expect((await call('/api/consultant/slots')).status).toBe(401);
    expect(await call('/api/consultant/session', { method: 'POST', body: { passcode: 'wrong passcode here' } })).toMatchObject({ status: 401, body: { error: 'wrong passcode' } });
    const signedIn = await call('/api/consultant/session', { method: 'POST', body: { passcode: PASSCODE } });
    expect(signedIn.status).toBe(200);
    const cookie = signedIn.cookie!;
    expect(cookie).toMatch(/^paid-consultation-consultant=/);
    expect((await call('/api/consultant/session', { cookie })).body).toEqual({ signedIn: true });

    const start = new Date(Date.now() + 3600_000).toISOString();
    const made = await call('/api/consultant/slots', { method: 'POST', cookie, body: { start, minutes: 30, price: 3000 } });
    expect(made.status).toBe(201);
    expect((await call('/api/consultant/slots', { method: 'POST', cookie, body: { start, minutes: 30, price: 3000 } })).status).toBe(409);
    expect((await call('/api/consultant/slots', { method: 'POST', cookie, body: { start, minutes: 5, price: 3000 } })).status).toBe(400);

    const free = await call('/api/slots');
    expect(free.body.slots).toEqual([expect.objectContaining({ id: made.body.id, price: 3000, currency: 'usd' })]);
    expect((await call(`/api/consultant/slots/${made.body.id}`, { method: 'DELETE', cookie })).status).toBe(204);
  });

  test('booking without a Stripe key answers 500 and says what to set', async () => {
    const res = await call('/api/bookings', { method: 'POST', body: { slotId: 'x', name: 'Ana' } });
    expect(res).toMatchObject({ status: 500, body: { error: expect.stringContaining('STRIPE_SECRET_KEY') } });
  });

  test('nobody gets a token or a status for a booking that is not theirs', async () => {
    const id = '6f1c2a7e-0000-4000-8000-000000000001';
    expect((await call(`/api/bookings/${id}/token?as=client`, { method: 'POST' })).status).toBe(404);
    expect((await call(`/api/bookings/${id}/token?as=consultant`, { method: 'POST' })).status).toBe(404);
    expect((await call(`/api/bookings/${id}?as=admin`)).status).toBe(404);
  });

  test('the Stripe webhook refuses a bad signature and accepts a signed delivery', async () => {
    const payload = JSON.stringify({ id: 'evt_api_1', object: 'event', type: 'customer.created', data: { object: {} } });
    const bad = await fetch('/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': 't=1,v1=00' }, body: payload });
    expect(bad.status).toBe(400);
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: STRIPE_WEBHOOK_SECRET });
    const good = await fetch('/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': signature, 'content-type': 'application/json' }, body: payload });
    expect(good.status).toBe(200);
  });
});
