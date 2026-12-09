import assert from 'node:assert/strict';
import { test } from 'vitest';
import Stripe from 'stripe';

import { MemoryStore } from '../server/lib/memory-store';
import { handleStripeWebhook } from '../server/lib/stripe';
import { pendingReading, READING_ID, T0 } from './helpers';

// A made-up signing secret: the payloads are signed here with Stripe's own
// test helper, the way Stripe signs real deliveries.
const SECRET = 'whsec_' + 'test'.repeat(8);

function signed(event: object, secret = SECRET): { body: string; signature: string } {
  const body = JSON.stringify(event);
  return { body, signature: Stripe.webhooks.generateTestHeaderString({ payload: body, secret }) };
}

function event(id: string, type: string, object: Record<string, unknown>) {
  return { id, object: 'event', type, api_version: '2026-11-18.endive', created: 1, data: { object } };
}

/** What Stripe sends when the hold on the card is in place: 10 minutes at 1.50. */
function capturable(id: string, over: Record<string, unknown> = {}) {
  return event(id, 'payment_intent.amount_capturable_updated', {
    id: 'pi_1',
    object: 'payment_intent',
    status: 'requires_capture',
    amount: 1500,
    amount_capturable: 1500,
    currency: 'usd',
    capture_method: 'manual',
    metadata: { readingId: READING_ID },
    ...over,
  });
}

async function setup() {
  const store = new MemoryStore(() => T0);
  await store.create(pendingReading());
  return store;
}

test('the hold on the card makes the reading authorized', async () => {
  const store = await setup();
  const { body, signature } = signed(capturable('evt_1'));
  assert.deepEqual(await handleStripeWebhook(body, signature, SECRET, store, T0), { status: 200, note: 'authorized' });
  const r = (await store.reading(READING_ID))!;
  assert.equal(r.status, 'authorized');
  assert.equal(r.paymentIntentId, 'pi_1');
});

test('the same event delivered twice is applied once', async () => {
  const store = await setup();
  const { body, signature } = signed(capturable('evt_1'));
  await handleStripeWebhook(body, signature, SECRET, store, T0);
  assert.deepEqual(await handleStripeWebhook(body, signature, SECRET, store, T0), { status: 200, note: 'duplicate' });
  // A new event about the same hold changes nothing either.
  const again = signed(capturable('evt_2'));
  assert.equal((await handleStripeWebhook(again.body, again.signature, SECRET, store, T0)).note, 'already');
});

test('a hold that is smaller, in another currency or not capturable does not authorize', async () => {
  for (const [i, over] of [{ amount_capturable: 1499 }, { currency: 'eur' }, { status: 'requires_payment_method' }].entries()) {
    const store = await setup();
    const { body, signature } = signed(capturable(`evt_${i}`, over));
    assert.equal((await handleStripeWebhook(body, signature, SECRET, store, T0)).note, 'not_authorized', JSON.stringify(over));
    assert.equal((await store.reading(READING_ID))!.status, 'pending');
  }
});

test('a wrong signature, a changed body or no signature is refused with 400 and changes nothing', async () => {
  const store = await setup();
  const other = signed(capturable('evt_1'), 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleStripeWebhook(other.body, other.signature, SECRET, store, T0)).status, 400);
  const good = signed(capturable('evt_1'));
  assert.equal((await handleStripeWebhook(good.body.replace('1500', '9999'), good.signature, SECRET, store, T0)).status, 400);
  assert.equal((await handleStripeWebhook(good.body, null, SECRET, store, T0)).status, 400);
  assert.equal((await store.reading(READING_ID))!.status, 'pending');
});

test('checkout.session.expired marks a pending reading expired', async () => {
  const store = await setup();
  const { body, signature } = signed(event('evt_3', 'checkout.session.expired', { id: 'cs_test_1', object: 'checkout.session', metadata: { readingId: READING_ID } }));
  assert.equal((await handleStripeWebhook(body, signature, SECRET, store, T0)).note, 'expired');
  assert.equal((await store.reading(READING_ID))!.status, 'expired');
});

test('an expired event of another session does not touch the reading', async () => {
  const store = await setup();
  const { body, signature } = signed(event('evt_4', 'checkout.session.expired', { id: 'cs_test_other', object: 'checkout.session', metadata: { readingId: READING_ID } }));
  await handleStripeWebhook(body, signature, SECRET, store, T0);
  assert.equal((await store.reading(READING_ID))!.status, 'pending');
});

test('event types this application does not use are accepted', async () => {
  const store = await setup();
  const { body, signature } = signed(event('evt_5', 'payment_intent.created', { object: 'payment_intent' }));
  assert.deepEqual(await handleStripeWebhook(body, signature, SECRET, store, T0), { status: 200, note: 'ignored' });
});
