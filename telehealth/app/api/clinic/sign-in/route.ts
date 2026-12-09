import { body, handle, json, passcodeMatches } from '@/lib/http';
import { CLINICIAN_COOKIE, type Clinician } from '@/lib/people';
import { cookieHeader } from '@/lib/session';

// POST /api/clinic/sign-in { passcode }: stands in for your clinicians' sign-in.
export async function POST(request: Request) {
  return handle(async () => {
    if (!passcodeMatches('CLINICIAN_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
    const clinician: Clinician = { role: 'clinician' };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(CLINICIAN_COOKIE, clinician) } });
  });
}
