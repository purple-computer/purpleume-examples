import type { Reading } from '../server/lib/store';

export const T0 = Date.UTC(2030, 0, 1, 9, 0);
export const READING_ID = '0f8e6a4c-2b1d-4c3e-9f70-1a2b3c4d5e6f';

export function pendingReading(over: Partial<Reading> = {}): Reading {
  return {
    id: READING_ID,
    room: `reading-${READING_ID}`,
    clientId: 'c-1',
    clientName: 'Ana',
    maxMinutes: 10,
    pricePerMinute: 150,
    currency: 'usd',
    status: 'pending',
    createdAt: T0,
    checkoutSessionId: 'cs_test_1',
    checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_1',
    paymentIntentId: null,
    authorizedAt: null,
    endedAt: null,
    endReason: null,
    billedMinutes: null,
    amount: null,
    ...over,
  };
}
