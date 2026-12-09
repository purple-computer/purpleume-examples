// POST /api/clinic/visits/<id>/token: the clinician's token for the visit's
// room (and getToken, when the SDK reconnects), until the visit has ended.
import { clinicianToken } from '../../../../lib/visits';

export default defineVisitHandler(async (event) => {
  const clinician = requireClinician(event);
  return reply(event, await clinicianToken(visitDeps(), getRouterParam(event, 'id') ?? '', clinician));
});
