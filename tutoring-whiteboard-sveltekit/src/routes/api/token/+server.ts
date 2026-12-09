// POST /api/token {"link", "name", "seat"?}: a connection token for the
// lesson's room, as the tutor or the student. The page calls it to join, and
// the SDK calls it again (getToken) when it reconnects.
import { PURPLEUME_API_SECRET } from '$app/env/private';

import { accessToken, answer } from '#lib/server/handler.ts';
import { issueToken } from '#lib/server/lessons.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => answer(event, PURPLEUME_API_SECRET, (body, secret) => issueToken(accessToken(secret), secret, body));
