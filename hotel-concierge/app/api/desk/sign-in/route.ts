import type { Visitor } from '@/lib/desk';
import { body, handle, json, passcodeMatches } from '@/lib/http';
import { cookieHeader } from '@/lib/session';

// POST /api/desk/sign-in { passcode }: stands in for your staff sign-in.
export async function POST(request: Request) {
  return handle(async () => {
    if (!passcodeMatches('CONCIERGE_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
    const concierge: Visitor = { role: 'concierge' };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(concierge) } });
  });
}
