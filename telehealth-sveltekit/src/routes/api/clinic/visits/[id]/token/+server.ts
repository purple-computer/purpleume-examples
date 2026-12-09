// POST /api/clinic/visits/<id>/token: the clinician's token for the visit's
// room (and getToken, when the SDK reconnects), until the visit has ended.
import { clinicianToken } from '#lib/server/visits.ts';
import { reply, requireClinician, visitDeps } from '#lib/server/telehealth.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => {
  const clinician = requireClinician(event);
  return reply(event, () => clinicianToken(visitDeps(), event.params.id, clinician));
};
