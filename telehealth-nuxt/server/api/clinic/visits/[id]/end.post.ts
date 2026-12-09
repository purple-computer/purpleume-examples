// POST /api/clinic/visits/<id>/end: ends the visit and closes its room, which
// disconnects both people.
import { endVisit } from '../../../../lib/visits';

export default defineVisitHandler(async (event) => {
  requireClinician(event);
  return reply(event, await endVisit(visitDeps(), getRouterParam(event, 'id') ?? ''));
});
