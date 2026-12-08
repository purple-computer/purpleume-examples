// POST /api/token {"room": "..."}: a connection token for the signed-in user.
// The page calls it to join, and the SDK calls it again (getToken) to reconnect.
import { error, json } from '@sveltejs/kit';
import { PURPLEUME_API_SECRET } from '$app/env/private';

import { mayEnter, mintToken } from '#lib/server/rooms.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!PURPLEUME_API_SECRET) error(500, 'Set PURPLEUME_API_SECRET on the server');
  // Who: the user from the signed cookie, never an identity the browser sends.
  if (!locals.user) error(401, 'Sign in first');
  const body = (await request.json().catch(() => null)) as { room?: unknown } | null;
  const room = typeof body?.room === 'string' ? body.room : '';
  // Which room: checked on the server, for this user.
  if (!mayEnter(locals.user, room)) error(403, 'You may not enter this room');
  return json({ token: mintToken(PURPLEUME_API_SECRET, locals.user, room) }, { headers: { 'cache-control': 'no-store' } });
};
