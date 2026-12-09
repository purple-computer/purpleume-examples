// POST /api/revoke {"id"}: the organizer revokes an invite. The link stops
// working, and if that person is in the room they are removed at once.
import { purpleume } from '../lib/config.js';
import { hostOnly } from '../lib/host.js';
import { json, readJson } from '../lib/http.js';
import { identityFor } from '../lib/links.js';
import { updateInvite } from '../lib/store.js';

export async function POST(request) {
  return hostOnly(request, async () => {
    const body = await readJson(request);
    const id = typeof body?.id === 'string' ? body.id : '';
    if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'id: an invite id' }, 400);
    const invite = await updateInvite(id, { revokedAt: new Date().toISOString() });
    if (!invite) return json({ error: 'no such invite' }, 404);
    let removed = false;
    try {
      // ban: the token they still hold cannot bring them back either. /api/join
      // gives no new one, because the invite is revoked.
      await purpleume().participants.remove(invite.room, identityFor(id), { ban: true });
      removed = true;
    } catch (err) {
      if (err?.code !== 'not_found') throw err; // not in the room: nothing to do
    }
    return json({ id, revoked: true, removed });
  });
}
