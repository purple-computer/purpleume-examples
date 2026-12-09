// GET /api/clinic/visits: the visits, newest first, with who is waiting.
import { listForClinic } from '../../lib/visits';

export default defineVisitHandler(async (event) => {
  requireClinician(event);
  return reply(event, await listForClinic(visitDeps()));
});
