import assert from 'node:assert/strict';
import { test } from 'vitest';
import Stripe from 'stripe';

import { MemoryStore } from '../src/lib/server/memory-store.ts';
import { HOLD_MS } from '../src/lib/server/rules.ts';
import { handleStripeWebhook } from '../src/lib/server/stripe.ts';

// A made-up signing secret: the payloads are signed here with Stripe's own
// test helper, the way Stripe signs real deliveries.
const SECRET = 'whsec_' + 'test'.repeat(8);
const T0 = Date.UTC(2030, 0, 1, 9, 0);

function signed(event: object, secret = SECRET): { body: string; signature: string } {
  const body = JSON.stringify(event);
  return { body, signature: Stripe.webhooks.generateTestHeaderString({ payload: body, secret }) };
}

function sessionEvent(id: string, type: string, session: Record<string, unknown>) {
  return { id, object: 'event', type, api_version: '2026-11-18.endive', created: 1, data: { object: { object: 'checkout.session', ...session } } };
}

async function setup() {
  const store = new MemoryStore(() => T0);
  const start = T0 + 3600_000;
  await store.addSlot({ id: 's1', start, end: start + 1800_000, price: 3000, bookingId: null });
  await store.hold(
    {
      id: 'b1',
      slotId: 's1',
      start,
      end: start + 1800_000,
      price: 3000,
      status: 'pending',
      clientId: 'c-1',
      clientName: 'Ana',
      holdUntil: T0 + HOLD_MS,
      checkoutSessionId: null,
      checkoutUrl: null,
      room: 'consultation-1',
      closed: false,
    },
    T0,
  );
  await store.setCheckout('b1', 'cs_test_1', 'https://checkout.stripe.com/c/pay/cs_test_1');
  return store;
}

const completed = sessionEvent('evt_1', 'checkout.session.completed', { id: 'cs_test_1', payment_status: 'paid', metadata: { bookingId: 'b1' } });

test('a signed checkout.session.completed with payment_status paid makes the booking paid', async () => {
  const store = await setup();
  const { body, signature } = signed(completed);
  assert.deepEqual(await handleStripeWebhook(body, signature, SECRET, store, T0), { status: 200, note: 'paid' });
  assert.equal((await store.booking('b1'))!.status, 'paid');
});

test('the same event delivered twice is applied once', async () => {
  const store = await setup();
  const { body, signature } = signed(completed);
  await handleStripeWebhook(body, signature, SECRET, store, T0);
  assert.deepEqual(await handleStripeWebhook(body, signature, SECRET, store, T0), { status: 200, note: 'duplicate' });
});

test('a wrong signature, a changed body or no signature is refused with 400 and changes nothing', async () => {
  const store = await setup();
  const other = signed(completed, 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleStripeWebhook(other.body, other.signature, SECRET, store, T0)).status, 400);
  const good = signed(completed);
  const tampered = good.body.replace('"b1"', '"b1" ');
  assert.equal((await handleStripeWebhook(tampered, good.signature, SECRET, store, T0)).status, 400);
  assert.equal((await handleStripeWebhook(good.body, null, SECRET, store, T0)).status, 400);
  assert.equal((await store.booking('b1'))!.status, 'pending');
});

test('completed but not paid (payment_status unpaid) does not confirm the booking', async () => {
  const store = await setup();
  const { body, signature } = signed(sessionEvent('evt_2', 'checkout.session.completed', { id: 'cs_test_1', payment_status: 'unpaid', metadata: { bookingId: 'b1' } }));
  assert.equal((await handleStripeWebhook(body, signature, SECRET, store, T0)).note, 'ignored');
  assert.equal((await store.booking('b1'))!.status, 'pending');
});

test('a session that is not the booking\'s own does not confirm it', async () => {
  const store = await setup();
  const { body, signature } = signed(sessionEvent('evt_3', 'checkout.session.completed', { id: 'cs_test_other', payment_status: 'paid', metadata: { bookingId: 'b1' } }));
  assert.equal((await handleStripeWebhook(body, signature, SECRET, store, T0)).note, 'missing');
  assert.equal((await store.booking('b1'))!.status, 'pending');
});

test('checkout.session.expired releases the slot', async () => {
  const store = await setup();
  const { body, signature } = signed(sessionEvent('evt_4', 'checkout.session.expired', { id: 'cs_test_1', payment_status: 'unpaid', metadata: { bookingId: 'b1' } }));
  assert.equal((await handleStripeWebhook(body, signature, SECRET, store, T0)).note, 'released');
  assert.equal((await store.booking('b1'))!.status, 'expired');
});

test('event types this application does not use are accepted', async () => {
  const store = await setup();
  const { body, signature } = signed({ id: 'evt_5', object: 'event', type: 'payment_intent.created', data: { object: { object: 'payment_intent' } } });
  assert.deepEqual(await handleStripeWebhook(body, signature, SECRET, store, T0), { status: 200, note: 'ignored' });
});
