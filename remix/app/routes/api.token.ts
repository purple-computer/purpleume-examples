// POST /api/token {"room": "..."}: a fresh token for the signed-in member.
// A resource route (no component): the SDK's getToken calls it when it
// reconnects after the first token has expired.
import { data } from 'react-router';

import { mayEnter, mintToken } from '../rooms.server';
import { getUser } from '../session.server';
import type { Route } from './+types/api.token';

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== 'POST') return data({ error: 'use POST' }, { status: 405 });
  // Who: the member in the session cookie, never an identity the browser sends.
  const user = await getUser(request);
  if (!user) return data({ error: 'Sign in first' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { room?: unknown } | null;
  const roomId = typeof body?.room === 'string' ? body.room : '';
  // Which room: the same check as the room page's loader.
  if (!mayEnter(user, roomId)) return data({ error: 'You may not enter this room' }, { status: 403 });
  return data({ token: mintToken(user, roomId) }, { headers: { 'cache-control': 'no-store' } });
}
