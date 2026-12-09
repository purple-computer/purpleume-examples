// POST /api/clinic/visits/<id>/admit: lets the waiting patient in. From now
// on the patient's token route answers with a token.
import { admit } from '../../../../lib/visits';

export default defineVisitHandler(async (event) => {
  requireClinician(event);
  return reply(event, await admit(visitDeps(), getRouterParam(event, 'id') ?? ''));
});
