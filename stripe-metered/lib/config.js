// Settings from the environment, and the clients made from them. Server-side
// only: neither secret ever reaches the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import Stripe from 'stripe';

import { ConfigError } from './http.js';

function need(name, hint) {
  const v = process.env[name];
  if (!v) throw new ConfigError(`Set ${name} on the server (${hint ?? 'see .env.example'})`);
  return v;
}

let signer;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (signer ??= new AccessToken({ apiSecret: need('PURPLEUME_API_SECRET') }));
}

let client;
/** The REST API, for scripts/catch-up.mjs. */
export function purpleume() {
  return (client ??= new PurpleumeClient({ apiSecret: need('PURPLEUME_API_SECRET') }));
}

export function webhookSecret() {
  return need('PURPLEUME_WEBHOOK_SECRET', 'the whsec_... of your webhook endpoint');
}

/** The passcode of the call page. It stands in for your own sign-in. */
export function memberPasscode() {
  const p = need('MEMBER_PASSCODE');
  if (p.length < 12) throw new ConfigError('Set MEMBER_PASSCODE to at least 12 characters (see .env.example)');
  return p;
}

/** The name of the Stripe billing meter's events (scripts/setup-stripe.mjs creates the meter). */
export function meterEventName() {
  return process.env.STRIPE_METER_EVENT || 'video_call_seconds';
}

/** seconds (default): send the seconds of each stay; minutes: round each stay up to whole minutes. */
export function meterUnit() {
  const unit = process.env.METER_UNIT || 'seconds';
  if (unit !== 'seconds' && unit !== 'minutes') throw new ConfigError('METER_UNIT must be seconds or minutes');
  return unit;
}

/**
 * Your customers and their Stripe customer ids: ACCOUNTS=acme=cus_123,globex=cus_456.
 * In your application this is a column of your accounts table.
 */
export function accounts() {
  const raw = need('ACCOUNTS', 'account=cus_... pairs, separated by commas');
  const map = new Map();
  for (const pair of raw.split(',')) {
    const [slug, customer] = pair.split('=').map((s) => s?.trim());
    if (!/^[a-z0-9]{2,20}$/.test(slug ?? '') || !/^cus_[A-Za-z0-9]+$/.test(customer ?? '')) {
      throw new ConfigError(`ACCOUNTS: "${pair}" is not account=cus_...`);
    }
    map.set(slug, customer);
  }
  return map;
}

let stripeClient;
/**
 * The Stripe client. STRIPE_API_BASE points it at a local fake (stripe-mock,
 * or the one in the tests) instead of api.stripe.com.
 */
export function stripe() {
  if (stripeClient) return stripeClient;
  const key = need('STRIPE_SECRET_KEY', 'sk_test_... while you try it');
  const options = { maxNetworkRetries: 2, timeout: 8000 };
  if (process.env.STRIPE_API_BASE) {
    const u = new URL(process.env.STRIPE_API_BASE);
    Object.assign(options, { host: u.hostname, port: u.port || (u.protocol === 'http:' ? 80 : 443), protocol: u.protocol.slice(0, -1) });
  }
  return (stripeClient = new Stripe(key, options));
}
