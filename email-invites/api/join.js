// POST /api/join {"invite", "name"?}: the Join button of the join page. The
// signed link value is the authorization: it names the invite and the room,
// and only this server can make one. getToken posts it again on reconnect, so
// a reconnect works while the invite is valid and not revoked.
import { accessToken } from '../lib/config.js';
import { allow, clientIp, ConfigError, json, readJson } from '../lib/http.js';
import { identityFor } from '../lib/links.js';
import { inviteFromLink } from './invitation.js';

const JOIN_EARLY_SECONDS = 15 * 60; // the room opens to invitees this long before the start

// purpleume:excerpt start
export async function POST(request) {
  if (!allow(`join:${clientIp(request)}`, 20, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  try {
    const body = await readJson(request);
    // The signature, the expiry, and whether the organizer revoked it.
    const r = await inviteFromLink(body?.invite);
    if (r.error) return json({ error: r.error }, r.status);
    const { invite } = r;
    const opensAt = Date.parse(invite.startsAt) - JOIN_EARLY_SECONDS * 1000;
    if (Date.now() < opensAt) return json({ error: 'too early', opensAt: new Date(opensAt).toISOString() }, 425);

    const token = accessToken().mint({
      room: invite.room,
      // The invite id, not the address: identities appear in webhooks and logs.
      identity: identityFor(invite.id),
      name: invite.name || 'Guest',
      ttl: 600, // seconds to join; people already in the call stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
    });
    return json({ token, room: invite.room });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
// purpleume:excerpt end
