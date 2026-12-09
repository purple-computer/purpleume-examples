// GET /api/clinic/session: whether this browser is signed in as a clinician.
// The route middleware of the clinic pages asks it; every clinic route checks
// the cookie again, since that check is the one that matters.
export default defineVisitHandler(async (event) => ({ clinician: clinicianOf(event) !== null }));
