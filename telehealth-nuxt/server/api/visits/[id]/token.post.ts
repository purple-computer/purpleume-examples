// POST /api/visits/<id>/token: the patient's token, only once the clinician
// has admitted this patient (and getToken, when the SDK reconnects).
import { patientToken } from '../../../lib/visits';

export default defineVisitHandler(async (event) => {
  return reply(event, await patientToken(visitDeps(), getRouterParam(event, 'id') ?? '', patientOf(event)));
});
