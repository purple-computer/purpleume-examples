// npm run setup-stripe -- [price per minute in cents]: creates, in Stripe test
// mode, the billing meter, a product with a usage-based price on it, and one
// test customer subscribed to that price. Prints the values for .env.
//
// It refuses a live key: create live objects in the Stripe dashboard, after
// you have checked the setup in test mode.
import { pathToFileURL } from 'node:url';

import { meterEventName, meterUnit, stripe } from '../lib/config.js';

export async function setup({ centsPerMinute, currency, client = stripe(), eventName = meterEventName(), unit = meterUnit() }) {
  // The meter sums the "value" of the events per Stripe customer.
  const meter = await client.billing.meters.create({
    display_name: 'Video call time',
    event_name: eventName,
    default_aggregation: { formula: 'sum' },
    customer_mapping: { type: 'by_id', event_payload_key: 'stripe_customer_id' },
    value_settings: { event_payload_key: 'value' },
  });
  const product = await client.products.create({ name: 'Video calls' });
  // In seconds, the price of one second; Stripe takes up to 12 decimals.
  const perUnit = unit === 'seconds' ? centsPerMinute / 60 : centsPerMinute;
  const price = await client.prices.create({
    product: product.id,
    currency,
    unit_amount_decimal: perUnit.toFixed(12).replace(/\.?0+$/, ''),
    recurring: { interval: 'month', usage_type: 'metered', meter: meter.id },
  });
  // A customer to try it with. send_invoice needs no card in test mode.
  const customer = await client.customers.create({ name: 'Acme (test)', email: 'billing@example.com' });
  await client.subscriptions.create({
    customer: customer.id,
    items: [{ price: price.id }],
    collection_method: 'send_invoice',
    days_until_due: 30,
  });
  return { meter: meter.id, price: price.id, customer: customer.id };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_') && !process.env.STRIPE_API_BASE) {
    console.error('Use a test-mode key (sk_test_...) here. Set up live mode in the Stripe dashboard.');
    process.exit(2);
  }
  const centsPerMinute = Number(process.argv[2] ?? 1);
  if (!(centsPerMinute > 0)) {
    console.error('usage: npm run setup-stripe -- [cents per minute, default 1]');
    process.exit(2);
  }
  const r = await setup({ centsPerMinute, currency: (process.env.CURRENCY || 'usd').toLowerCase() });
  console.log(`Meter ${r.meter} and price ${r.price} created. Put this in .env:\n\nACCOUNTS=acme=${r.customer}`);
}
