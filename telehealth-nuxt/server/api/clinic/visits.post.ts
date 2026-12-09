// POST /api/clinic/visits: a new visit and the path of the link to send the patient.
import { createVisit } from '../../lib/visits';

export default defineVisitHandler(async (event) => {
  requireClinician(event);
  return reply(event, await createVisit(visitDeps()));
});
