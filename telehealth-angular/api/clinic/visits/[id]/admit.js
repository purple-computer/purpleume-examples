// POST /api/clinic/visits/<id>/admit: lets the waiting patient in. From now
// on the patient's token function answers with a token.
import { clinicianOf, handle, json, roomOf, segment } from '../../../_lib.js';
import { store } from '../../../_store.js';
import { forClinic } from '../../visits.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!clinicianOf(request)) return json({ error: 'sign in as a clinician' }, 401);
    const id = segment(request, 4);
    if (!roomOf(id)) return json({ error: 'no such visit' }, 404);
    const result = await store().admit(id, Date.now());
    if ('error' in result) return json({ error: result.error === 'missing' ? 'no such visit' : 'nobody is waiting for this visit' }, result.error === 'missing' ? 404 : 409);
    return json(forClinic(result.visit));
  });
}
