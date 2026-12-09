import { CLINICIAN_COOKIE } from '@/lib/people';
import { cookieHeader } from '@/lib/session';

// POST /api/clinic/sign-out
export function POST() {
  return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(CLINICIAN_COOKIE, null) } });
}
