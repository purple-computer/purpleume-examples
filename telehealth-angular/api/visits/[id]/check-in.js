// POST /api/visits/<id>/check-in {"name": "..."}: the patient arrives in the
// waiting room. The server makes the identity and keeps it, with the visit,
// in a signed cookie; the first patient to check in owns the visit.
import { randomUUID } from 'node:crypto';

import { PATIENT_COOKIE, body, cleanName, cookieHeader, handle, json, patientOf, roomOf, segment } from '../../_lib.js';
import { store } from '../../_store.js';

/** @type {Record<string, [number, string]>} */
const REFUSED = {
  missing: [404, 'no such visit'],
  ended: [410, 'this visit has ended'],
  taken: [409, 'someone else has checked in for this visit'],
  not_waiting: [409, 'not waiting'],
};

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const id = segment(request, 3);
    if (!roomOf(id)) return json({ error: 'no such visit' }, 404);
    const name = cleanName((await body(request)).name);
    if (!name) return json({ error: 'enter your name' }, 400);
    const patient = { visit: id, identity: patientOf(request, id)?.identity ?? `patient-${randomUUID()}`, name };
    const result = await store().checkIn(id, patient.identity, name, Date.now());
    if ('error' in result) {
      const [status, error] = REFUSED[result.error];
      return json({ error }, status);
    }
    return json({ status: result.visit.status }, 200, { 'set-cookie': cookieHeader(PATIENT_COOKIE, patient) });
  });
}
