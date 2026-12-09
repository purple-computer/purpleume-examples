// The consultant's session. The sign-in is a mock with one passcode,
// CONSULTANT_PASSCODE: replace it with your real sign-in (see the README).
import { HttpAnswer, answer, bodyOf, isConsultant, limit, signIn, signOut } from '#lib/server/consultation.ts';
import type { RequestHandler } from './$types';

// GET: whether the consultant is signed in.
export const GET: RequestHandler = ({ cookies }) => answer(async () => ({ body: { signedIn: isConsultant(cookies) } }));

// POST {"passcode": "..."}: signs in.
export const POST: RequestHandler = (event) =>
  answer(async () => {
    // Few tries per IP address, so the passcode cannot be guessed by trying.
    await limit(event, null, 'sign-in', 10, 600);
    const { passcode } = await bodyOf(event.request);
    if (typeof passcode !== 'string' || !signIn(event.cookies, passcode)) throw new HttpAnswer(401, 'wrong passcode');
    return { body: { signedIn: true } };
  });

// DELETE: signs out.
export const DELETE: RequestHandler = ({ cookies }) =>
  answer(async () => {
    signOut(cookies);
    return { status: 204, body: null };
  });
