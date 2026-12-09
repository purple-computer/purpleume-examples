import { giveConsent } from '../../../lib/actions';

// POST /api/interviews/<id>/consent {"key", "consent": true}: the candidate
// agrees to be recorded.
export default defineInterviewHandler(async (event) =>
  answer(event, await giveConsent(useKv(), apiSecret(), interviewId(event), await jsonBody(event))),
);
