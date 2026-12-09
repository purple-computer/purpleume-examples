import { scheduleInterview } from '../lib/actions';

// POST /api/interviews {"candidateName", "position"}: schedule an interview.
export default defineInterviewHandler(async (event) =>
  answer(event, await scheduleInterview(useKv(), apiSecret(), interviewerOf(event), await jsonBody(event))),
);
