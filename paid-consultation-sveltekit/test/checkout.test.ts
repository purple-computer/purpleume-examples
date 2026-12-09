import assert from 'node:assert/strict';
import { test } from 'vitest';

import { CHECKOUT_EXPIRES_SECONDS } from '../src/lib/server/rules.ts';
import type { Booking } from '../src/lib/server/store.ts';
import { createCheckout, type CheckoutClient } from '../src/lib/server/stripe.ts';

const T0 = Date.UTC(2030, 0, 1, 9, 0);
const booking: Booking = {
  id: '6f1c2a7e-0000-4000-8000-000000000001',
  slotId: 's1',
  start: T0 + 3600_000,
  end: T0 + 3600_000 + 45 * 60_000,
  price: 4500,
  status: 'pending',
  clientId: 'c-1',
  clientName: 'Ana',
  holdUntil: T0 + 1,
  checkoutSessionId: null,
  checkoutUrl: null,
  room: 'consultation-1',
  closed: false,
};

test('the Checkout Session carries the booking id, the price, an expiry and an idempotency key', async () => {
  const calls: { params: Record<string, unknown>; options: Record<string, unknown> }[] = [];
  // A stand-in for the Stripe client: no request leaves this test.
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Record<string, unknown>, options: Record<string, unknown>) => {
          calls.push({ params, options });
          return { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' };
        },
      },
    },
  } as unknown as CheckoutClient;
  const session = await createCheckout(stripe, booking, 'https://consult.example', 'eur', T0);
  assert.deepEqual(session, { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
  const { params, options } = calls[0]!;
  assert.deepEqual(params.metadata, { bookingId: booking.id });
  assert.equal(params.expires_at, T0 / 1000 + CHECKOUT_EXPIRES_SECONDS);
  assert.equal(params.success_url, `https://consult.example/booking/${booking.id}`);
  assert.deepEqual(params.line_items, [
    { quantity: 1, price_data: { currency: 'eur', unit_amount: 4500, product_data: { name: 'Video consultation, 45 minutes' } } },
  ]);
  assert.deepEqual(options, { idempotencyKey: `checkout-${booking.id}` });
});
