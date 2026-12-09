// POST /api/clinic/sign-in {"passcode": "..."}: the clinician's cookie. The
// passcode stands in for your clinicians' sign-in.
import { randomUUID } from 'node:crypto';

import { CLINICIAN_COOKIE, body, cookieHeader, handle, json, passcodeMatches } from '../_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!passcodeMatches('CLINICIAN_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
    const clinician = { identity: `clinician-${randomUUID()}`, name: 'Clinician' };
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader(CLINICIAN_COOKIE, clinician) });
  });
}
