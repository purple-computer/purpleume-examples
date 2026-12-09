// POST /api/token {"invite", "name", "seat"?}: a connection token for the
// party's room, and the party's video. The page calls it to join, and the SDK
// calls it again (getToken) when it reconnects.
import { issue } from '#lib/server/party.ts';
import { accessToken, handle } from '#lib/server/watch-party.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => handle(event, (body, apiSecret) => issue(accessToken(apiSecret), apiSecret, body));
