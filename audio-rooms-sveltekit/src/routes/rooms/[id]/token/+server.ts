// POST /rooms/<id>/token: a token for this room with the visitor's role: host,
// speaker or listener. The page asks again after an invitation, after being
// moved back to the audience, and when the SDK reconnects (getToken).
import { json } from '@sveltejs/kit';

import { allowed, findRoom, mint, store } from '#lib/server/app.ts';
import type { RequestHandler } from './$types';

const answer = (status: number, error: string) => json({ error }, { status, headers: { 'cache-control': 'no-store' } });

export const POST: RequestHandler = async (event) => {
  // Who: the identity from the cookies, never one the browser sends.
  const me = event.locals.me;
  if (!me) return answer(401, 'choose a name first');
  if (!(await allowed(event, me.identity, 'token', 30, 60))) return answer(429, 'too many requests, slow down');
  const room = await findRoom(event.params.id);
  if (!room) return answer(404, 'no such room');
  // The role from the server's records: a listener who edits the page still
  // gets a listener token.
  const s = store();
  const role = await s.role(room, me.identity);
  if (role === 'removed') return answer(403, 'the host removed you from this room');
  await s.seen(room.id, { identity: me.identity, name: me.name, role });
  return json({ token: mint(room, me.identity, me.name, role), role }, { headers: { 'cache-control': 'no-store' } });
};
