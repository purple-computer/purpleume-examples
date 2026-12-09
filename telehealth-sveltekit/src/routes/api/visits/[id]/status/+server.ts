// GET /api/visits/<id>/status: the waiting room asks this every few seconds
// until the clinician has admitted the patient.
import { visitStatus } from '#lib/server/visits.ts';
import { reply, visitDeps } from '#lib/server/telehealth.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => reply(event, () => visitStatus(visitDeps(), event.params.id, event.locals.patient));
