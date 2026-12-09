// POST /api/ban {"room", "identity", "hostKey", "everywhere"?, "hours"?, "reason"?}:
// a host removes someone with ban and adds them to the ban list.
import { ApiError, isValidIdentity } from '@purpleume/server';

import { addBan, ALL_ROOMS } from '../lib/bans.js';
import { handle } from '../lib/errors.js';
import { hostOf } from '../lib/host.js';
import { allow, clientIp, json, readJson } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';

export const MAX_HOURS = 24 * 30;

export async function POST(request) {
  if (!allow(`ban:${clientIp(request)}`, 30, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  return handle(async () => {
    const body = await readJson(request);
    const { room, host, error } = hostOf(request, body);
    if (error) return error;
    const identity = body.identity;
    if (!isValidIdentity(identity)) return json({ error: 'identity is required' }, 400);
    if (identity === host) return json({ error: 'you cannot ban yourself' }, 400);
    const hours = body.hours ?? 24;
    if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS) return json({ error: `hours: 1 to ${MAX_HOURS}` }, 400);
    const everywhere = body.everywhere === true;
    const reason = typeof body.reason === 'string' ? body.reason.slice(0, 200) : '';

    // purpleume:excerpt start
    // 1. Your list first, so that a token request that arrives in between is
    //    already refused.
    const now = Date.now();
    const until = now + hours * 3_600_000;
    await addBan(everywhere ? ALL_ROOMS : room, identity, { until, everywhere, reason, by: host, at: now });

    // 2. purpleUMe disconnects them now and refuses this identity in this
    //    room until the tokens issued for it have expired.
    let removed = true;
    try {
      await purpleume().participants.remove(room, identity, { ban: true });
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
      removed = false; // not in the room now; the list still keeps them out
    }
    console.log(JSON.stringify({ event: 'participant_banned', room, identity, everywhere, until: new Date(until).toISOString(), reason, by: host, removed }));
    return json({ identity, room: everywhere ? ALL_ROOMS : room, until: new Date(until).toISOString(), removed });
    // purpleume:excerpt end
  });
}
