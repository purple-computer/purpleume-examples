// GET /api/visits/<id>/status: the waiting room asks this every few seconds
// until the clinician has admitted the patient.
import { visitStatus } from '../../../lib/visits';

export default defineVisitHandler(async (event) => {
  return reply(event, await visitStatus(visitDeps(), getRouterParam(event, 'id') ?? '', patientOf(event)));
});
