// POST /api/leave: a student leaves the class. To come back they join again
// with the code, as a new student.
import { endSession, handle } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const cookie = await endSession(request);
    return new Response(null, { status: 204, headers: { 'set-cookie': cookie, 'cache-control': 'no-store' } });
  });
}
