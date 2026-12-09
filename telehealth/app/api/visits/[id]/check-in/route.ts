import { randomUUID } from 'node:crypto';

import { body, cleanName, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { PATIENT_COOKIE, patientOf, type Patient } from '@/lib/people';
import { cookieHeader } from '@/lib/session';
import { checkIn, type Refusal } from '@/lib/visits';

const REFUSED: Record<Refusal, [number, string]> = {
  missing: [404, 'no such visit'],
  ended: [410, 'this visit has ended'],
  taken: [409, 'someone else has checked in for this visit'],
  not_waiting: [409, 'not waiting'],
};

// POST /api/visits/<id>/check-in { name }: the patient arrives in the waiting
// room. The server makes the identity and keeps it, with the visit, in a
// signed cookie; the first patient to check in owns the visit.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const name = cleanName((await body(request)).name);
    if (!name) return json({ error: 'enter your name' }, 400);
    const patient: Patient = { visit: id, identity: patientOf(request, id)?.identity ?? `patient-${randomUUID()}`, name };
    const result = await checkIn(kv(), id, patient.identity, name, Date.now());
    if ('error' in result) {
      const [status, error] = REFUSED[result.error];
      return json({ error }, status);
    }
    return json({ status: result.visit.status }, 200, { 'set-cookie': cookieHeader(PATIENT_COOKIE, patient) });
  });
}
