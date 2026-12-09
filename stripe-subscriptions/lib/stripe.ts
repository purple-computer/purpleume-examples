// Stripe Checkout in subscription mode, the customer portal, and the
// subscription webhooks. Server-side only.
import Stripe from 'stripe';

import { ConfigError } from './errors';
import type { Kv } from './kv';
import { getMember, hasAccess, memberOfCustomer, planOfPrice, saveMember, type Member, type Plan } from './members';

let client: Stripe | undefined;
export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new ConfigError('Set STRIPE_SECRET_KEY (see .env.example).');
  return (client ??= new Stripe(key));
}

/** The parts of the Stripe client this app calls: the tests pass a stand-in. */
export type StripeApi = { checkout: { sessions: Pick<Stripe['checkout']['sessions'], 'create'> }; billingPortal: { sessions: Pick<Stripe['billingPortal']['sessions'], 'create'> } };

function priceOf(plan: Plan): string {
  const name = plan === 'speaker' ? 'STRIPE_PRICE_SPEAKER' : 'STRIPE_PRICE_MEMBER';
  const price = process.env[name];
  if (!price) throw new ConfigError(`Set ${name} to the id of a recurring price (price_...) (see .env.example).`);
  return price;
}

/**
 * A Checkout Session for a subscription. The member id goes in the
 * subscription's metadata, so every subscription event names the member.
 */
export async function createCheckout(api: StripeApi, member: Member, plan: Plan, origin: string): Promise<string> {
  const session = await api.checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: priceOf(plan), quantity: 1 }],
    ...(member.customerId ? { customer: member.customerId } : { customer_email: member.email }),
    client_reference_id: member.id,
    subscription_data: { metadata: { memberId: member.id } },
    success_url: `${origin}/?checkout=done`,
    cancel_url: `${origin}/`,
  });
  if (!session.url) throw new Error('Stripe returned a Checkout Session without a URL');
  return session.url;
}

/** The customer portal: plan changes, card changes and cancellations happen there. */
export async function createPortal(api: StripeApi, member: Member, origin: string): Promise<string | null> {
  if (!member.customerId) return null;
  const session = await api.billingPortal.sessions.create({ customer: member.customerId, return_url: `${origin}/` });
  return session.url;
}

export type WebhookResult = { status: number; note: string };

/** Takes a member whose access ended out of the live room. */
export type RemoveMember = (member: Member) => Promise<void>;

const SUBSCRIPTION_EVENTS = new Set(['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted']);

/**
 * Verifies a Stripe webhook delivery and applies it. `rawBody` is the exact
 * text of the request: the signature covers it.
 *
 * customer.subscription.created, .updated and .deleted write the status and
 * the plan to the member named in the subscription's metadata. When a member
 * who had access loses it, `removeMember` takes them out of the live room.
 * Repeated deliveries and events older than the last one applied are skipped.
 */
export async function handleStripeWebhook(rawBody: string, signature: string | null, secret: string, kv: Kv, removeMember: RemoveMember): Promise<WebhookResult> {
  let event: Stripe.Event;
  try {
    // Static: verifying needs the webhook secret only, not the API key.
    event = Stripe.webhooks.constructEvent(rawBody, signature ?? '', secret);
  } catch (err) {
    if (err instanceof Stripe.errors.StripeSignatureVerificationError) return { status: 400, note: 'bad signature' };
    throw err;
  }
  if (await kv.get(`stripe:${event.id}`)) return { status: 200, note: 'duplicate' };

  let note = 'ignored';
  if (SUBSCRIPTION_EVENTS.has(event.type)) {
    const sub = event.data.object as Stripe.Subscription;
    const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
    const member = (sub.metadata?.memberId ? await getMember(kv, sub.metadata.memberId) : null) ?? (await memberOfCustomer(kv, customerId));
    if (!member) note = 'no member';
    // Stripe does not promise the order of deliveries: an older event does not undo a newer one.
    else if (member.updated && member.updated > event.created) note = 'older than the last update';
    else {
      const had = hasAccess(member);
      const next: Member = {
        ...member,
        customerId,
        subscriptionId: sub.id,
        status: event.type === 'customer.subscription.deleted' ? 'canceled' : sub.status,
        plan: planOfPrice(sub.items?.data?.[0]?.price?.id) ?? member.plan,
        updated: event.created,
      };
      await saveMember(kv, next);
      // If this fails, the event is not remembered and Stripe delivers it again.
      if (had && !hasAccess(next)) await removeMember(next);
      note = `${next.status} ${next.plan ?? ''}`.trim();
    }
  }
  // Remembered after it was applied: if applying failed, Stripe delivers it again.
  await kv.set(`stripe:${event.id}`, 1, 7 * 24 * 3600);
  return { status: 200, note };
}
