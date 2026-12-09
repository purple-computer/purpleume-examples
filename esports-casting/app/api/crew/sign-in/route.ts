import { isCaster, visitorOf, type Visitor } from '@/lib/event';
import { body, handle, json, passcodeMatches } from '@/lib/http';
import { cookieHeader } from '@/lib/session';

// POST /api/crew/sign-in { passcode, as: "producer" | "caster-1" | "caster-2" }:
// stands in for your staff sign-in.
export async function POST(request: Request) {
  return handle(async () => {
    const input = await body(request);
    if (!passcodeMatches('CREW_PASSCODE', input.passcode)) return json({ error: 'wrong passcode' }, 403);
    if (input.as !== 'producer' && !isCaster(input.as)) return json({ error: 'sign in as producer, caster-1 or caster-2' }, 400);
    const crew: Visitor = { role: 'crew', as: input.as };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(crew) } });
  });
}

// GET /api/crew/sign-in: who this browser is signed in as, for the crew pages.
export function GET(request: Request) {
  const v = visitorOf(request);
  return v?.role === 'crew' ? json({ as: v.as }) : json({ error: 'sign in' }, 403);
}
