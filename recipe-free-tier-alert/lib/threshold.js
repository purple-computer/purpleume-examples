// What to do with each event. usage.free_tier_threshold arrives at 80 and at
// 100 percent of the account's free allowance (meter free_allowance), or of a
// paid plan's spending limit (meter spending_limit), once per billing period,
// meter and percent. Everything else is accepted and ignored.
import { PurpleumeClient } from '@purpleume/server';

/** The alert for one usage.free_tier_threshold event, as plain text and fields. */
export function describe(data, freeTier = null) {
  const until = String(data.periodEnd ?? '').slice(0, 10) || 'the end of the period';
  let text;
  if (data.meter === 'free_allowance') {
    text = `purpleUMe: ${data.percent}% of the free allowance used ($${data.usedUsd} of $${data.allowanceUsd}) in the billing period that ends ${until}.`;
    if (data.percent >= 100) {
      text += ' On the Free plan, new joins are refused and open rooms close 5 minutes later, until the period ends, a credit is added or the account moves to a paid plan.';
    }
  } else if (data.meter === 'spending_limit') {
    text = `purpleUMe: ${data.percent}% of the monthly spending limit used ($${data.usedUsd} of $${data.allowanceUsd}) in the billing period that ends ${until}.`;
    if (data.percent >= 100) {
      text += ' New joins are refused and open rooms close within 30 minutes, until the period ends or the limit is raised in the dashboard.';
    }
  } else {
    // Older meters counted in minutes, and meters added later.
    text = `purpleUMe: ${data.percent}% of ${data.meter} used (${data.used} of ${data.included}) in the billing period that ends ${until}.`;
  }
  if (freeTier?.usedUsd) text += ` Now: $${freeTier.usedUsd} of $${freeTier.allowanceUsd} on the ${freeTier.plan ?? 'current'} plan.`;
  return { text, meter: data.meter, percent: data.percent, periodEnd: data.periodEnd ?? null };
}

/** The account's free tier now, from GET /v1/usage, or null without an API key. */
export async function currentFreeTier(now = new Date()) {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  const today = now.toISOString().slice(0, 10);
  globalThis.freeTierAlertClient ??= new PurpleumeClient({ apiSecret });
  // freeTier is the whole current billing period whatever the range: one day is enough.
  const report = await globalThis.freeTierAlertClient.usage.get({ from: today, to: today }, { timeoutMs: 4000 });
  return report.freeTier ?? null;
}

/** Posts the alert to the team chat's incoming webhook, when one is set. */
export async function postToChat(text) {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return false;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(4000),
  });
  // Throwing makes the endpoint answer 500, and purpleUMe retries the delivery.
  if (!res.ok) throw new Error(`team chat answered ${res.status}`);
  return true;
}

// purpleume:excerpt start
/**
 * Handles one verified event. The parts are passed in so the tests can
 * replace them; the endpoint uses the real ones.
 */
export async function handleEvent(event, { store, freeTier = currentFreeTier, chat = postToChat }) {
  if (event.type !== 'usage.free_tier_threshold') return 'ignored';
  const data = event.data;
  // The usage now, for numbers next to the event's. A failure here should not
  // hold the alert back: send it without them.
  const now = await freeTier().catch((err) => {
    console.warn(`GET /v1/usage failed: ${err.code ?? err.message}`);
    return null;
  });
  const alert = describe(data, now);
  // The banner on the admin page stays until someone acknowledges it. A later
  // threshold (100 after 80) replaces it.
  await store.setAlert({ ...alert, eventId: event.id, created: event.created });
  const sent = await chat(alert.text);
  console.log(`${event.id}: ${alert.text}${sent ? ' (sent to the team chat)' : ''}`);
  return 'alerted';
}
// purpleume:excerpt end
