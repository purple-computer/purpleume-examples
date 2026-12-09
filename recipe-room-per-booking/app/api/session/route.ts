import { json } from '@/lib/http';
import { clearCookieHeader, cookieHeader, USERS } from '@/lib/session';

// POST /api/session {"userId"}: "Sign in as" for the demo. DELETE signs out.
// Replace both with your auth library.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { userId?: unknown } | null;
  const userId = typeof body?.userId === 'string' && body.userId in USERS ? body.userId : null;
  if (!userId) return json({ error: 'unknown user' }, 400);
  return json({ userId }, 200, { 'set-cookie': cookieHeader(userId) });
}

export async function DELETE() {
  return json({ ok: true }, 200, { 'set-cookie': clearCookieHeader });
}
