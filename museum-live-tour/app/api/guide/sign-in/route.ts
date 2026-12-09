import type { Visitor } from '@/lib/tours';
import { body, handle, json, passcodeMatches } from '@/lib/http';
import { cookieHeader } from '@/lib/session';

// POST /api/guide/sign-in { passcode }: stands in for the museum's staff sign-in.
export async function POST(request: Request) {
  return handle(async () => {
    if (!passcodeMatches('GUIDE_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
    const guide: Visitor = { role: 'guide' };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(guide) } });
  });
}
