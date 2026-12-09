// POST /api/visits/<id>/check-in {"name": "..."}: the patient arrives in the
// waiting room. The server makes the identity and keeps it, with the visit,
// in a signed cookie; the first patient to check in owns the visit.
import { checkIn } from '../../../lib/visits';

export default defineVisitHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) as { name?: unknown } | null;
  return reply(event, await checkIn(visitDeps(), getRouterParam(event, 'id') ?? '', patientOf(event), body?.name));
});
