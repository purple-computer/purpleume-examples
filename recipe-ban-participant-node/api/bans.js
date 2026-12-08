// POST /api/bans {"room", "hostKey"}: the bans that apply to this room (its
// own and those for every room). Hosts only. POST, so the hostKey does not
// end up in URLs and logs.
import { listBans } from '../lib/bans.js';
import { handle } from '../lib/errors.js';
import { hostOf } from '../lib/host.js';
import { allow, clientIp, json, readJson } from '../lib/http.js';

export async function POST(request) {
  if (!allow(`bans:${clientIp(request)}`, 60, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  return handle(async () => {
    const { room, error } = hostOf(request, await readJson(request));
    if (error) return error;
    const bans = (await listBans(room)).map((b) => ({ ...b, until: new Date(b.until).toISOString(), at: new Date(b.at).toISOString() }));
    return json({ bans });
  });
}
