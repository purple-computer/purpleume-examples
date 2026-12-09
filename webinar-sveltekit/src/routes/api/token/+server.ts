// POST /api/token: a token for the webinar room, by the role in the session
// cookie. The page calls it to join, and the SDK calls it again (getToken)
// when it reconnects.
import { accessToken, respond, room } from '#lib/server/context.ts';
import { tokenFor } from '#lib/server/webinar.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => respond(event, async (session) => tokenFor(accessToken(), room(), session));
