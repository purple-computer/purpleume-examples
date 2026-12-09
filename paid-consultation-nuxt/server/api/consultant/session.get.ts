// GET /api/consultant/session: whether the consultant is signed in. The
// sign-in is a mock with one passcode, CONSULTANT_PASSCODE: replace it with
// your real sign-in (see the README).
export default defineConsultationHandler(async (event) => ({ signedIn: isConsultant(event) }));
