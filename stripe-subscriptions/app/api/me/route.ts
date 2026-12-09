import { handle, json } from '@/lib/http';
import { hasAccess } from '@/lib/members';
import { currentMember } from '@/lib/server';

// GET /api/me: the signed-in member and their subscription, as the webhooks keep it.
export async function GET(request: Request) {
  return handle(async () => {
    const m = await currentMember(request);
    if (!m) return json({ error: 'sign in first' }, 401);
    return json({ email: m.email, status: m.status ?? null, plan: m.plan ?? null, access: hasAccess(m), canManage: !!m.customerId });
  });
}
