import { MINUTE_CHOICES } from '@/lib/billing';
import { handle, json, pricePerMinute, store, sweepSoon } from '@/lib/server';
import { currency } from '@/lib/stripe';

// GET /api/status: what the start page shows. Whether the reader is
// available, the price of a minute and the lengths a client can buy.
export async function GET() {
  return handle(async () => {
    sweepSoon();
    const now = Date.now();
    return json({
      readerAvailable: (await store().readerAvailableUntil()) > now,
      pricePerMinute: pricePerMinute(),
      currency: currency(),
      choices: MINUTE_CHOICES,
    });
  });
}
