// The +server.ts routes, called as SvelteKit calls them, with a cookie jar per
// browser. Stripe's API is a stand-in here; its webhooks are signed with
// Stripe's own test helper. No purpleUMe or Stripe account is needed.
import { decodeToken } from '@purpleume/server';
import { describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' as string | undefined,
  CONSULTANT_PASSCODE: 'test-passcode-for-the-consultant',
  STRIPE_SECRET_KEY: undefined as string | undefined,
  STRIPE_API_BASE: undefined as string | undefined,
  STRIPE_WEBHOOK_SECRET: 'whsec_' + 'test'.repeat(8),
  CURRENCY: undefined,
  CRON_SECRET: 'test-cron-secret-0123456789',
  // No Redis: slots and bookings are in memory, as on your computer.
  UPSTASH_REDIS_REST_URL: undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined,
  KV_REST_API_URL: undefined,
  KV_REST_API_TOKEN: undefined,
  VERCEL: undefined,
}));
vi.mock('$app/env/private', () => env);
vi.mock('$app/env', () => ({ dev: true }));

// A stand-in for the Stripe client's API calls; the static webhook helpers are Stripe's own.
const created = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('stripe', async (importOriginal) => {
  const real = ((await importOriginal()) as { default: { webhooks: unknown; errors: unknown } }).default;
  class FakeStripe {
    static webhooks = real.webhooks;
    static errors = real.errors;
    checkout = {
      sessions: {
        create: async (params: { metadata: { bookingId: string } }) => {
          created.push(params);
          return { id: `cs_test_${params.metadata.bookingId}`, url: `https://checkout.stripe.test/${params.metadata.bookingId}` };
        },
      },
    };
  }
  return { default: FakeStripe };
});

const Stripe = (await import('stripe')).default;
const slots = await import('../src/routes/api/slots/+server.ts');
const bookings = await import('../src/routes/api/bookings/+server.ts');
const booking = await import('../src/routes/api/bookings/[id]/+server.ts');
const token = await import('../src/routes/api/bookings/[id]/token/+server.ts');
const session = await import('../src/routes/api/consultant/session/+server.ts');
const consultantSlots = await import('../src/routes/api/consultant/slots/+server.ts');
const consultantSlot = await import('../src/routes/api/consultant/slots/[id]/+server.ts');
const cron = await import('../src/routes/api/cron/close-rooms/+server.ts');
const webhook = await import('../src/routes/api/webhooks/stripe/+server.ts');

type Handler = (event: never) => Response | Promise<Response>;

/** One browser: its cookies, kept between requests like a real one. */
class Browser {
  jar = new Map<string, string>();
  cookies = {
    get: (name: string) => this.jar.get(name),
    set: (name: string, value: string) => void this.jar.set(name, value),
    delete: (name: string) => void this.jar.delete(name),
  };

  constructor(readonly ip = '192.0.2.10') {}

  async send(handler: Handler, path: string, init: RequestInit = {}, params: Record<string, string> = {}) {
    const url = new URL(path, 'http://localhost');
    const event = { url, params, request: new Request(url, init), cookies: this.cookies, getClientAddress: () => this.ip };
    const res = await handler(event as never);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  json(handler: Handler, path: string, method = 'GET', body?: unknown, params: Record<string, string> = {}) {
    const init: RequestInit = { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined };
    return this.send(handler, path, init, params);
  }
}

function signedDelivery(event: object, headers: Record<string, string> = {}) {
  const payload = JSON.stringify(event);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET });
  return { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signature, ...headers }, body: payload };
}

async function signedInConsultant() {
  const consultant = new Browser('192.0.2.20');
  expect((await consultant.json(session.POST, '/api/consultant/session', 'POST', { passcode: env.CONSULTANT_PASSCODE })).status).toBe(200);
  return consultant;
}

describe('the consultant', () => {
  test('signs in with the passcode only, and only then publishes slots', async () => {
    const consultant = new Browser('192.0.2.21');
    expect((await consultant.json(consultantSlots.GET, '/api/consultant/slots')).status).toBe(401);
    expect(await consultant.json(session.POST, '/api/consultant/session', 'POST', { passcode: 'wrong passcode here' })).toEqual({ status: 401, body: { error: 'wrong passcode' } });
    expect((await consultant.json(session.POST, '/api/consultant/session', 'POST', { passcode: env.CONSULTANT_PASSCODE })).status).toBe(200);
    expect([...consultant.jar.keys()]).toEqual(['paid-consultation-consultant']);
    expect((await consultant.json(session.GET, '/api/consultant/session')).body).toEqual({ signedIn: true });

    const start = new Date(Date.now() + 2 * 24 * 3600_000).toISOString();
    const made = await consultant.json(consultantSlots.POST, '/api/consultant/slots', 'POST', { start, minutes: 30, price: 3000 });
    expect(made.status).toBe(201);
    expect((await consultant.json(consultantSlots.POST, '/api/consultant/slots', 'POST', { start, minutes: 30, price: 3000 })).status).toBe(409);
    expect((await consultant.json(consultantSlots.POST, '/api/consultant/slots', 'POST', { start, minutes: 5, price: 3000 })).status).toBe(400);

    const free = await new Browser().json(slots.GET, '/api/slots');
    expect(free.body.slots).toContainEqual(expect.objectContaining({ id: made.body.id, price: 3000, currency: 'usd' }));
    expect((await new Browser().json(consultantSlot.DELETE, `/api/consultant/slots/${made.body.id}`, 'DELETE', undefined, { id: made.body.id })).status).toBe(401);
    expect((await consultant.json(consultantSlot.DELETE, `/api/consultant/slots/${made.body.id}`, 'DELETE', undefined, { id: made.body.id })).status).toBe(204);

    expect((await consultant.json(session.DELETE, '/api/consultant/session', 'DELETE')).status).toBe(204);
    expect((await consultant.json(session.GET, '/api/consultant/session')).body).toEqual({ signedIn: false });
  });
});

describe('a booking from Checkout to the call', () => {
  test('without a Stripe key, booking answers 500 and says what to set', async () => {
    const res = await new Browser().json(bookings.POST, '/api/bookings', 'POST', { slotId: 'x', name: 'Ana' });
    expect(res).toMatchObject({ status: 500, body: { error: expect.stringContaining('STRIPE_SECRET_KEY') } });
  });

  test('paid only by the signed webhook; tokens only for the two people of the booking', async () => {
    env.STRIPE_SECRET_KEY = 'sk_test_stand_in';
    try {
      const consultant = await signedInConsultant();
      const start = new Date(Date.now() + 3 * 60_000).toISOString();
      const slot = await consultant.json(consultantSlots.POST, '/api/consultant/slots', 'POST', { start, minutes: 15, price: 2500 });
      expect(slot.status).toBe(201);

      const client = new Browser('192.0.2.30');
      const stranger = new Browser('192.0.2.40');
      expect((await client.json(bookings.POST, '/api/bookings', 'POST', { slotId: slot.body.id, name: '  ' })).status).toBe(400);
      const booked = await client.json(bookings.POST, '/api/bookings', 'POST', { slotId: slot.body.id, name: 'Ana' });
      expect(booked.status).toBe(201);
      const id: string = booked.body.bookingId;
      expect(booked.body.checkoutUrl).toBe(`https://checkout.stripe.test/${id}`);
      expect(created.at(-1)).toMatchObject({ metadata: { bookingId: id }, success_url: `http://localhost/booking/${id}` });
      // The slot is held: nobody else can book it, and it is gone from the list.
      expect((await stranger.json(bookings.POST, '/api/bookings', 'POST', { slotId: slot.body.id, name: 'Bo' })).status).toBe(409);
      expect((await stranger.json(slots.GET, '/api/slots')).body.slots.map((s: { id: string }) => s.id)).not.toContain(slot.body.id);

      const params = { id };
      const status = () => client.json(booking.GET, `/api/bookings/${id}?as=client`, 'GET', undefined, params);
      expect((await status()).body).toMatchObject({ status: 'pending', clientName: 'Ana', checkoutUrl: booked.body.checkoutUrl });
      expect(await client.json(token.POST, `/api/bookings/${id}/token?as=client`, 'POST', undefined, params)).toEqual({ status: 403, body: { error: 'not_paid' } });

      // Coming back from Checkout confirms nothing; a forged webhook neither.
      const paidEvent = { id: `evt_${id}`, object: 'event', type: 'checkout.session.completed', data: { object: { object: 'checkout.session', id: `cs_test_${id}`, payment_status: 'paid', metadata: { bookingId: id } } } };
      const forged = await stranger.send(webhook.POST, '/api/webhooks/stripe', { ...signedDelivery(paidEvent), headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=00' } });
      expect(forged.status).toBe(400);
      expect((await status()).body.status).toBe('pending');
      expect(await stranger.send(webhook.POST, '/api/webhooks/stripe', signedDelivery(paidEvent))).toEqual({ status: 200, body: { received: true } });
      expect((await status()).body).toMatchObject({ status: 'paid', checkoutUrl: null });

      // Paid, and within five minutes of the start: tokens for the two of them.
      const clientToken = await client.json(token.POST, `/api/bookings/${id}/token?as=client`, 'POST', undefined, params);
      expect(clientToken.status).toBe(200);
      const { claims } = decodeToken(clientToken.body.token);
      expect(claims).toMatchObject({ sub: 'client', name: 'Ana', moderation: true });
      expect(claims.room).toMatch(/^consultation-/);
      expect(claims.grants?.sources).toEqual(['camera', 'microphone']);
      const consultantToken = await consultant.json(token.POST, `/api/bookings/${id}/token?as=consultant`, 'POST', undefined, params);
      const theirs = decodeToken(consultantToken.body.token).claims;
      expect(theirs.sub).toBe('consultant');
      expect(theirs.room).toBe(claims.room);
      // Never valid past the end of the slot.
      expect(claims.exp * 1000).toBeLessThanOrEqual(Date.parse(start) + 15 * 60_000);

      // Anyone else: 404, whatever role they ask for.
      for (const as of ['client', 'consultant', 'admin']) {
        expect((await stranger.json(token.POST, `/api/bookings/${id}/token?as=${as}`, 'POST', undefined, params)).status).toBe(404);
        expect((await stranger.json(booking.GET, `/api/bookings/${id}?as=${as}`, 'GET', undefined, params)).status).toBe(404);
      }
    } finally {
      env.STRIPE_SECRET_KEY = undefined;
    }
  });
});

describe('the Stripe webhook and the cron route', () => {
  test('a bad signature is refused; a signed delivery of another type is accepted', async () => {
    const event = { id: 'evt_other_1', object: 'event', type: 'customer.created', data: { object: {} } };
    const bad = await new Browser().send(webhook.POST, '/api/webhooks/stripe', { ...signedDelivery(event), headers: { 'stripe-signature': 't=1,v1=00' } });
    expect(bad.status).toBe(400);
    expect((await new Browser().send(webhook.POST, '/api/webhooks/stripe', signedDelivery(event))).status).toBe(200);
  });

  test('with CRON_SECRET set, the cron route needs it as a Bearer token', async () => {
    expect((await new Browser().json(cron.GET, '/api/cron/close-rooms')).status).toBe(401);
    const res = await new Browser().send(cron.GET, '/api/cron/close-rooms', { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
    expect(res).toEqual({ status: 200, body: { closed: 0 } });
  });
});
