import { saveScorecard } from '../../../lib/actions';

// PUT /api/interviews/<id>/scorecard {"scores", "notes"}: the signed-in
// interviewer's own scorecard, saved as they type.
export default defineInterviewHandler(async (event) =>
  answer(event, await saveScorecard(useKv(), interviewerOf(event), interviewId(event), await jsonBody(event))),
);
