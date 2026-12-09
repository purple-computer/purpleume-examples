// Turning purpleUMe events into Stripe meter events. No I/O here except
// reportStay, so the rules can be tested on their own.
import { accounts, meterEventName, meterUnit, stripe } from './config.js';

// A room belongs to one of your customers: its name is "<account>:<call>".
// Your server picks room names, so a page cannot bill another account.
export const ACCOUNT_RE = /^[a-z0-9]{2,20}$/;
export const CALL_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function roomFor(account, call) {
  return `${account}:${call}`;
}

/** The account a room name belongs to, or null for rooms that are not billed here. */
export function accountOf(room) {
  const i = typeof room === 'string' ? room.indexOf(':') : -1;
  const account = i > 0 ? room.slice(0, i) : '';
  return ACCOUNT_RE.test(account) && CALL_RE.test(room.slice(i + 1)) ? account : null;
}

/** The quantity for one stay: seconds as they are, or whole minutes rounded up. */
export function quantity(durationSeconds, unit) {
  const s = Math.max(0, Math.round(Number(durationSeconds) || 0));
  return unit === 'minutes' ? Math.ceil(s / 60) : s;
}

/**
 * The meter event for a participant.left event, or a reason why there is none.
 * The purpleUMe event id becomes Stripe's identifier: Stripe refuses a second
 * meter event with the same identifier (for at least 24 hours), so a webhook
 * retry and scripts/catch-up.mjs cannot bill one stay twice.
 */
export function meterEventFor(event, { customers, eventName, unit }) {
  if (event?.type !== 'participant.left') return { skip: 'not participant.left' };
  const account = accountOf(event.data?.room?.name);
  if (!account) return { skip: 'room not billed here' };
  const customer = customers.get(account);
  if (!customer) return { skip: `no Stripe customer for ${account}` };
  const value = quantity(event.data.durationSeconds, unit);
  if (value === 0) return { skip: 'zero length' };
  return {
    meterEvent: {
      event_name: eventName,
      identifier: event.id,
      timestamp: event.created, // Unix seconds: when the participant left
      payload: { stripe_customer_id: customer, value: String(value) },
    },
    account,
  };
}

// purpleume:excerpt start
/**
 * Reports one participant.left to Stripe. Returns what happened; throws on
 * errors worth retrying (Stripe down, a network failure).
 */
export async function reportStay(event) {
  const r = meterEventFor(event, { customers: accounts(), eventName: meterEventName(), unit: meterUnit() });
  if (r.skip) return { status: 'skipped', reason: r.skip };
  try {
    await stripe().billing.meterEvents.create(r.meterEvent);
  } catch (err) {
    // 4xx from Stripe (a customer that does not exist, an identifier already
    // used, a timestamp too old): retrying will not change it. Log the event
    // id so it can be looked at, and do not make purpleUMe retry.
    if (err?.type === 'StripeInvalidRequestError') {
      console.error(JSON.stringify({ event: 'meter_event_refused', id: event.id, code: err.code ?? null, message: err.message }));
      return { status: 'refused', reason: err.message };
    }
    throw err;
  }
  const { value } = r.meterEvent.payload;
  console.log(JSON.stringify({ event: 'meter_event_sent', id: event.id, account: r.account, value, unit: meterUnit() }));
  return { status: 'sent', account: r.account, value: Number(value) };
}
// purpleume:excerpt end

// Whether an account may start calls: an active or trialing subscription in
// Stripe. Asked at most once a minute per account and instance.
const cache = new Map();
export async function hasActiveSubscription(customer, now = Date.now()) {
  const hit = cache.get(customer);
  if (hit && hit.until > now) return hit.ok;
  const list = await stripe().subscriptions.list({ customer, status: 'all', limit: 10 });
  const ok = list.data.some((s) => s.status === 'active' || s.status === 'trialing');
  cache.set(customer, { ok, until: now + 60_000 });
  return ok;
}
