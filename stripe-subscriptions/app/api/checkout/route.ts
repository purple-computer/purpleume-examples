import { body, handle, json, originOf } from '@/lib/http';
import { hasAccess } from '@/lib/members';
import { currentMember } from '@/lib/server';
import { createCheckout, stripe } from '@/lib/stripe';

// POST /api/checkout { plan }: a Stripe Checkout Session in subscription mode.
// The member gets access in the webhook, not on the page Stripe sends them back to.
export async function POST(request: Request) {
  return handle(async () => {
    const member = await currentMember(request);
    if (!member) return json({ error: 'sign in first' }, 401);
    if (hasAccess(member)) return json({ error: 'you already have a subscription: change it in Manage billing' }, 409);
    const plan = (await body(request)).plan === 'speaker' ? 'speaker' : 'member';
    return json({ url: await createCheckout(stripe(), member, plan, originOf(request)) });
  });
}
