// POST /api/token: a token for the show's room, for the visitor in the signed
// cookie. The page calls it to join, and the SDK again (getToken) when it
// reconnects.
import { accessToken, showRoom } from '#lib/server/config.ts';
import { answer, sessionOf } from '#lib/server/http.ts';
import { token } from '#lib/server/show.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ cookies }) => answer(token(accessToken(), showRoom(), sessionOf(cookies)));
