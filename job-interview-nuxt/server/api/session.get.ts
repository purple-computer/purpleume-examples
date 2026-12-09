// GET /api/session: who is signed in, for the pages. null when nobody is.
export default defineInterviewHandler((event) => ({ interviewer: interviewerOf(event) }));
