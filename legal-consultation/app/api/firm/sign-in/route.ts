import { lawyerOf, type Visitor } from '@/lib/firm';
import { body, handle, json, passcodeMatches } from '@/lib/http';
import { cookieHeader } from '@/lib/session';

// POST /api/firm/sign-in { passcode, lawyer }: stands in for the firm's
// staff accounts. The lawyer chosen here is who joins their appointments.
export async function POST(request: Request) {
  return handle(async () => {
    const input = await body(request);
    if (!passcodeMatches('FIRM_PASSCODE', input.passcode)) return json({ error: 'wrong passcode' }, 403);
    const lawyer = lawyerOf(input.lawyer);
    if (!lawyer) return json({ error: 'choose who you are' }, 400);
    const v: Visitor = { role: 'lawyer', lawyer: lawyer.id };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(v) } });
  });
}
