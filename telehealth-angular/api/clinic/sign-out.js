// POST /api/clinic/sign-out: clears the clinician's cookie.
import { CLINICIAN_COOKIE, cookieHeader, json } from '../_lib.js';

export async function POST() {
  return json({ ok: true }, 200, { 'set-cookie': cookieHeader(CLINICIAN_COOKIE, null) });
}
