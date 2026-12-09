import { handle, json, originOf } from '@/lib/http';
import { currentMember } from '@/lib/server';
import { createPortal, stripe } from '@/lib/stripe';

// POST /api/portal: the Stripe customer portal, for plan changes and cancelling.
export async function POST(request: Request) {
  return handle(async () => {
    const member = await currentMember(request);
    if (!member) return json({ error: 'sign in first' }, 401);
    const url = await createPortal(stripe(), member, originOf(request));
    return url ? json({ url }) : json({ error: 'subscribe first' }, 409);
  });
}
