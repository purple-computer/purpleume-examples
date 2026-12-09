// GET  /api/clinic/visits: the visits, newest first, with who is waiting.
// POST /api/clinic/visits: a new visit link to send to a patient.
import { clinicianOf, handle, json, newVisitId } from '../_lib.js';
import { store } from '../_store.js';

/** @param {import('../_store.js').Visit} v */
export function forClinic(v) {
  const { patient: _patient, ...rest } = v;
  return { ...rest, path: `/visit/${v.id}` };
}

/** @param {Request} request */
export async function GET(request) {
  return handle(async () => {
    if (!clinicianOf(request)) return json({ error: 'sign in as a clinician' }, 401);
    return json({ visits: (await store().list()).map(forClinic), now: Date.now() });
  });
}

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!clinicianOf(request)) return json({ error: 'sign in as a clinician' }, 401);
    const visit = await store().create(newVisitId(), Date.now());
    return json(forClinic(visit));
  });
}
