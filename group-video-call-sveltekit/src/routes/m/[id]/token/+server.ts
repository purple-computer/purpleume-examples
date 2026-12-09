// POST /m/<id>/token: a token for the meeting's room. The call calls it to
// join, and the SDK calls it again (getToken) when it reconnects.
import { json } from '@sveltejs/kit';

import { accessToken, apiSecret } from '#lib/server/config.ts';
import { COOKIE, unseal, type Attendee } from '#lib/server/session.ts';
import { meetingToken } from '#lib/server/tokens.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ params, cookies }) => {
  const secret = apiSecret();
  // Who: the attendee in the signed cookie, never an identity the browser sends.
  const attendee = unseal<Attendee>(secret, cookies.get(COOKIE));
  const { status, body } = meetingToken(accessToken(), secret, params.id, attendee);
  return json(body, { status, headers: { 'cache-control': 'no-store' } });
};
