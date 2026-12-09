// POST /api/clinic/session {"passcode": "..."}: the clinician's cookie. The
// passcode stands in for your clinicians' sign-in.
import { randomUUID } from 'node:crypto';

import { passcodeMatches } from '../../lib/session';

export default defineVisitHandler(async (event) => {
  // Few tries per address, so the passcode cannot be guessed by trying.
  limit(event, 'sign-in', 10, 600);
  const body = (await readBody(event).catch(() => null)) as { passcode?: unknown } | null;
  if (!passcodeMatches(clinicianPasscode(), body?.passcode)) throw new HttpAnswer(403, 'wrong passcode');
  setClinician(event, { identity: `clinician-${randomUUID()}`, name: 'Clinician' });
  return { ok: true };
});
