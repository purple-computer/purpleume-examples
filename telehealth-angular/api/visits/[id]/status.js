// GET /api/visits/<id>/status: the waiting room asks this every few seconds
// until the clinician has admitted the patient.
import { handle, json, patientOf, roomOf, segment } from '../../_lib.js';
import { store } from '../../_store.js';

/** @param {Request} request */
export async function GET(request) {
  return handle(async () => {
    const id = segment(request, 3);
    if (!roomOf(id)) return json({ error: 'no such visit' }, 404);
    const patient = patientOf(request, id);
    if (!patient) return json({ error: 'check in first' }, 401);
    const visit = await store().get(id);
    if (!visit) return json({ error: 'no such visit' }, 404);
    if (visit.patient !== patient.identity) return json({ error: 'someone else has checked in for this visit' }, 409);
    return json({ status: visit.status });
  });
}
