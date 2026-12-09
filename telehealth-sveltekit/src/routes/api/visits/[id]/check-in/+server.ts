// POST /api/visits/<id>/check-in {"name": "..."}: the patient arrives in the
// waiting room. The server makes the identity and keeps it, with the visit,
// in a signed cookie; the first patient to check in owns the visit.
import { checkIn } from '#lib/server/visits.ts';
import { reply, visitDeps } from '#lib/server/telehealth.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
  const body = (await event.request.json().catch(() => null)) as { name?: unknown } | null;
  return reply(event, () => checkIn(visitDeps(), event.params.id, event.locals.patient, body?.name));
};
