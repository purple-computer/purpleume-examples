// GET /api/clinic/me: whether this browser is signed in as a clinician. The
// route guard of /clinic asks it; every clinic function checks the cookie
// again, since that check is the one that matters.
import { clinicianOf, handle, json } from '../_lib.js';

/** @param {Request} request */
export async function GET(request) {
  return handle(async () => json({ clinician: clinicianOf(request) !== null }));
}
