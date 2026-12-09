// POST /api/visits/<id>/token: the patient's token, only once the clinician
// has admitted this patient (and getToken, when the SDK reconnects). The
// patient comes from the signed cookie, which hooks.server.ts read.
import { patientToken } from '#lib/server/visits.ts';
import { reply, visitDeps } from '#lib/server/telehealth.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => reply(event, () => patientToken(visitDeps(), event.params.id, event.locals.patient));
