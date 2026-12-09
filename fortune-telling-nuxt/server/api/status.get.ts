import { MINUTE_CHOICES } from '../lib/billing';

// GET /api/status: what the start page shows. Whether the reader is
// available, the price of a minute and the lengths a client can buy.
export default defineFortuneHandler(async (event) => {
  sweepSoon(event);
  return {
    readerAvailable: (await useStore().readerAvailableUntil()) > Date.now(),
    pricePerMinute: pricePerMinute(),
    currency: currency(),
    choices: [...MINUTE_CHOICES],
  };
});
