import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { decodeToken } from '@purpleume/server';
import Stripe from 'stripe';

import { closeEndedRooms, createApp } from '../app.mjs';
import { Bookings, TOKEN_TTL_SECONDS } from '../bookings.mjs';

// Made-up secrets in the right format: these tests call neither purpleUMe nor Stripe.
const apiSecret = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const consultantPasscode = 'consultant passcode';
const stripeWebhookSecret = 'whsec_test_0123456789abcdef';

// Stripe Checkout, replaced: each booking gets a made-up session.
const checkouts = [];
const stripe = {
  checkout: {
    sessions: {
      create: async (params, options) => {
        checkouts.push({ params, options });
        return { id: `cs_test_${checkouts.length}`, url: `https://checkout.stripe.test/${checkouts.length}` };
      },
    },
  },
};
const closed = [];
const rest = { rooms: { close: async (room) => { closed.push(room); } } };
let bookings;
let server;
let base;
let consultant;

before(async () => {
  bookings = new Bookings();
  server = createApp({ apiSecret, consultantPasscode, stripeWebhookSecret, stripe, rest, bookings, limitPerMinute: 10_000, signInLimit: 10_000, bookLimit: 10_000 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await call('POST', '/api/consultant/session', null, { passcode: consultantPasscode });
  consultant = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
beforeEach(() => {
  checkouts.length = 0;
  closed.length = 0;
});

function call(method, path, cookie, body, headers = {}) {
  return fetch(base + path, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
}

let nextStart = Date.now() + 60_000;
/** A slot three hours after the one before (each test gets its own time, so slots do not overlap). */
async function slot(minutes = 30, price = 3000) {
  nextStart += 3 * 3600_000;
  const res = await call('POST', '/api/consultant/slots', consultant, { start: new Date(nextStart).toISOString(), minutes, price });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

async function book(slotId, name = 'Ada') {
  const res = await call('POST', '/api/bookings', null, { slotId, name });
  assert.equal(res.status, 201);
  return { ...(await res.json()), client: res.headers.get('set-cookie').split(';')[0] };
}

function stripeEvent(type, object, id = `evt_${Math.random().toString(36).slice(2)}`) {
  const payload = JSON.stringify({ id, object: 'event', type, data: { object } });
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: stripeWebhookSecret });
  return call('POST', '/webhooks/stripe', null, payload, { 'stripe-signature': header });
}

const paid = (bookingId, sessionId) => stripeEvent('checkout.session.completed', { id: sessionId, object: 'checkout.session', payment_status: 'paid', metadata: { bookingId } });

test('healthz answers 200, the pages and the browser SDK are served', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Book a video consultation/);
  assert.match(await (await fetch(`${base}/consultant`)).text(), /Consultant/);
  assert.match(await (await fetch(`${base}/booking/00000000-0000-0000-0000-000000000000`)).text(), /Your consultation/);
  assert.match((await fetch(`${base}/rtc.js`)).headers.get('content-type'), /javascript/);
});

test('only the signed-in consultant publishes slots; overlapping slots are refused', async () => {
  assert.equal((await call('POST', '/api/consultant/session', null, { passcode: 'wrong' })).status, 401);
  assert.equal((await call('GET', '/api/consultant/slots')).status, 401);
  assert.equal((await call('POST', '/api/consultant/slots', 'paid-consultation-consultant=9999999999.forged', { start: new Date(Date.now() + 3600_000).toISOString(), minutes: 30, price: 3000 })).status, 401);
  const id = await slot();
  const s = bookings.slots(0).find((x) => x.slot.id === id).slot;
  const overlap = await call('POST', '/api/consultant/slots', consultant, { start: new Date(s.start + 60_000).toISOString(), minutes: 30, price: 3000 });
  assert.equal(overlap.status, 409);
  const bad = await call('POST', '/api/consultant/slots', consultant, { start: new Date(Date.now() - 1000).toISOString(), minutes: 30, price: 3000 });
  assert.equal(bad.status, 400);
});

test('booking holds the slot and opens Stripe Checkout for that booking', async () => {
  const slotId = await slot(45, 4500);
  const { bookingId, checkoutUrl } = await book(slotId);
  assert.equal(checkoutUrl, 'https://checkout.stripe.test/1');
  const { params, options } = checkouts[0];
  assert.equal(params.metadata.bookingId, bookingId);
  assert.equal(params.line_items[0].price_data.unit_amount, 4500);
  assert.equal(params.line_items[0].price_data.currency, 'usd');
  assert.equal(options.idempotencyKey, `checkout-${bookingId}`);
  assert.match(params.success_url, new RegExp(`/booking/${bookingId}$`));
  // Held: nobody else can book it, and it is not listed.
  assert.equal((await call('POST', '/api/bookings', null, { slotId, name: 'Bob' })).status, 409);
  const { slots } = await (await call('GET', '/api/slots')).json();
  assert.equal(slots.some((s) => s.id === slotId), false);
});

test('a booking becomes paid only from a verified webhook, once', async () => {
  const { bookingId, client } = await book(await slot());
  const status = async () => (await (await call('GET', `/api/bookings/${bookingId}?as=client`, client)).json()).status;
  assert.equal(await status(), 'pending');
  assert.equal((await call('POST', `/api/bookings/${bookingId}/token?as=client`, client)).status, 403, 'not paid');

  // Wrong signature, or a body changed on the way: refused.
  const payload = JSON.stringify({ id: 'evt_forged', object: 'event', type: 'checkout.session.completed', data: { object: { id: 'cs_test_1', payment_status: 'paid', metadata: { bookingId } } } });
  const wrong = Stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' });
  assert.equal((await call('POST', '/webhooks/stripe', null, payload, { 'stripe-signature': wrong })).status, 400);
  assert.equal(await status(), 'pending');

  const sessionId = bookings.booking(bookingId).checkoutSessionId;
  // Another session's payment does not count.
  assert.equal(await (await paid(bookingId, 'cs_test_other')).text(), 'missing');
  const first = await stripeEvent('checkout.session.completed', { id: sessionId, payment_status: 'paid', metadata: { bookingId } }, 'evt_pay_1');
  assert.equal(await first.text(), 'paid');
  const again = await stripeEvent('checkout.session.completed', { id: sessionId, payment_status: 'paid', metadata: { bookingId } }, 'evt_pay_1');
  assert.equal(await again.text(), 'duplicate');
  assert.equal(await status(), 'paid');
});

test('an expired Checkout Session frees the slot', async () => {
  const slotId = await slot();
  const { bookingId } = await book(slotId);
  const sessionId = bookings.booking(bookingId).checkoutSessionId;
  assert.equal(await (await stripeEvent('checkout.session.expired', { id: sessionId, metadata: { bookingId } })).text(), 'released');
  assert.equal(bookings.booking(bookingId).status, 'expired');
  assert.equal((await call('POST', '/api/bookings', null, { slotId, name: 'Bob' })).status, 201);
});

test('tokens: only for a paid booking, in its time, for its own room and role', async () => {
  // A slot that starts in two minutes: joining is open (five minutes early).
  const start = Date.now() + 120_000;
  const s = bookings.addSlot({ start, minutes: 15, price: 3000 });
  const { bookingId, client } = await book(s.id, 'Grace');
  await paid(bookingId, bookings.booking(bookingId).checkoutSessionId);
  const room = bookings.booking(bookingId).room;

  const c = decodeToken((await (await call('POST', `/api/bookings/${bookingId}/token?as=client`, client)).json()).token).claims;
  assert.equal(c.room, room);
  assert.match(room, /^consultation-[0-9a-f-]{36}$/);
  assert.equal(c.sub, 'client');
  assert.equal(c.name, 'Grace');
  assert.deepEqual(c.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'] });
  assert.equal(c.moderation, true);
  assert.equal(c.exp - c.iat, TOKEN_TTL_SECONDS);

  const k = decodeToken((await (await call('POST', `/api/bookings/${bookingId}/token?as=consultant`, consultant)).json()).token).claims;
  assert.equal(k.sub, 'consultant');
  assert.equal(k.room, room);

  // Someone else's browser, or the consultant role without the sign-in: no.
  assert.equal((await call('POST', `/api/bookings/${bookingId}/token?as=client`)).status, 404);
  assert.equal((await call('POST', `/api/bookings/${bookingId}/token?as=consultant`, client)).status, 404);
  assert.equal((await call('POST', `/api/bookings/${bookingId}/token`, client)).status, 404);
});

test('ended consultations: their rooms are closed once', async () => {
  const b = new Bookings();
  const s = b.addSlot({ start: Date.now() + 60_000, minutes: 15, price: 3000 });
  const booking = b.hold(s.id, 'c-1', 'Ada', Date.now());
  b.setCheckout(booking.id, 'cs_1', 'https://x');
  b.markPaid(booking.id, 'cs_1', Date.now());
  const rooms = [];
  const close = async (room) => { rooms.push(room); };
  assert.equal(await closeEndedRooms(b, close, s.end - 1), 0);
  assert.equal(await closeEndedRooms(b, close, s.end), 1);
  assert.equal(await closeEndedRooms(b, close, s.end + 60_000), 0);
  assert.deepEqual(rooms, [booking.room]);
});

test('without the settings, healthz works and the API says what to set', async () => {
  for (const [config, want] of [
    [{ apiSecret: '', consultantPasscode }, /PURPLEUME_API_SECRET/],
    [{ apiSecret, consultantPasscode: 'short' }, /CONSULTANT_PASSCODE/],
  ]) {
    const bare = createApp(config).listen(0);
    await new Promise((r) => bare.once('listening', r));
    const url = `http://127.0.0.1:${bare.address().port}`;
    try {
      assert.equal((await fetch(`${url}/healthz`)).status, 200);
      const res = await fetch(`${url}/api/slots`);
      assert.equal(res.status, 500);
      assert.match((await res.json()).error, want);
    } finally {
      bare.close();
    }
  }
});
