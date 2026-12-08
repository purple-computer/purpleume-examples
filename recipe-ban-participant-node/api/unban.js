// POST /api/unban {"room", "identity", "everywhere"?, "hostKey"}: lifts a ban
// from your list. Hosts only.
//
// purpleUMe's own ban from remove with ban: true cannot be lifted early: it
// ends by itself once the tokens issued for the identity have expired (a
// token lives at most 24 hours).
import { isValidIdentity } from '@purpleume/server';

import { ALL_ROOMS, liftBan } from '../lib/bans.js';
import { handle } from '../lib/errors.js';
import { hostOf } from '../lib/host.js';
import { allow, clientIp, json, readJson } from '../lib/http.js';

export async function POST(request) {
  if (!allow(`unban:${clientIp(request)}`, 30, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  return handle(async () => {
    const body = await readJson(request);
    const { room, host, error } = hostOf(request, body);
    if (error) return error;
    if (!isValidIdentity(body.identity)) return json({ error: 'identity is required' }, 400);
    await liftBan(body.everywhere === true ? ALL_ROOMS : room, body.identity);
    console.log(JSON.stringify({ event: 'ban_lifted', room, identity: body.identity, everywhere: body.everywhere === true, by: host }));
    return new Response(null, { status: 204 });
  });
}
