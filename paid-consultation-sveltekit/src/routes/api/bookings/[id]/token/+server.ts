// POST /api/bookings/<id>/token?as=client|consultant: a token for the
// booking's room. The page calls it to join, and the SDK calls it again
// (getToken) when it has to reconnect.
import { HttpAnswer, answer, bookingFor, closeEndedRoomsSoon, limit, mint } from '#lib/server/consultation.ts';
import { tokenDecision } from '#lib/server/rules.ts';
import type { RequestHandler } from './$types';

// purpleume:excerpt start
export const POST: RequestHandler = (event) =>
  answer(async () => {
    await limit(event, null, 'token', 30, 60);
    await closeEndedRoomsSoon();
    // The consultant's signed cookie, or the cookie of the client who booked:
    // anyone else gets 404.
    const { booking, role } = await bookingFor(event);
    // Only for a paid booking, only from a few minutes before the start until
    // the end, and never valid past the end (src/lib/server/rules.ts).
    const decision = tokenDecision(booking, Date.now());
    if (!decision.ok) throw new HttpAnswer(decision.status, decision.error);
    // The room comes from the booking and the identity from the role
    // ("consultant" or "client"); the browser sends neither. mint() signs it
    // locally with AccessToken from @purpleume/server, camera and microphone
    // only, moderation on (src/lib/server/consultation.ts).
    return { body: { token: mint(booking, role, decision.ttl) } };
  });
// purpleume:excerpt end
