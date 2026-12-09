import { boothOf, clean, type Visitor } from '@/lib/fair';
import { body, handle, json, passcodeMatches } from '@/lib/http';
import { cookieHeader } from '@/lib/session';

// POST /api/recruiter/sign-in { passcode, name, booth }: stands in for the
// recruiters' accounts. Each recruiter gets an id of their own, so several
// can work one booth at the same time.
export async function POST(request: Request) {
  return handle(async () => {
    const input = await body(request);
    if (!passcodeMatches('RECRUITER_PASSCODE', input.passcode)) return json({ error: 'wrong passcode' }, 403);
    const booth = boothOf(input.booth);
    const name = clean(input.name, 40);
    if (!booth || !name) return json({ error: 'enter your name and choose your booth' }, 400);
    const recruiter: Visitor = { role: 'recruiter', id: crypto.randomUUID(), name, booth: booth.id };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(recruiter) } });
  });
}
