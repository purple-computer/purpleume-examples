import { removeParticipant } from '../../../lib/actions';

// POST /api/interviews/<id>/remove {"identity"}: disconnect someone who
// joined the wrong interview, through the REST API.
export default defineInterviewHandler(async (event) =>
  answer(event, await removeParticipant(useKv(), usePurpleume().participants, interviewerOf(event), interviewId(event), await jsonBody(event))),
);
