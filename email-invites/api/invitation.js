// POST /api/invitation {"invite"}: what the join page shows before anyone
// clicks Join: the meeting and the invitee's name. It mints no token, so a
// mail scanner that opens the link creates no participant.
import { allow, clientIp, ConfigError, json, readJson } from '../lib/http.js';
import { verifyInvite } from '../lib/links.js';
import { getInvite } from '../lib/store.js';

/** The invite of a link value, or { status, error }. Shared with api/join.js. */
export async function inviteFromLink(value) {
  const v = verifyInvite(value);
  if (v.error) return { status: 400, error: v.error };
  const invite = await getInvite(v.id);
  if (!invite || invite.room !== v.room) return { status: 404, error: 'this invite no longer exists' };
  if (invite.revokedAt) return { status: 403, error: 'this invite was revoked' };
  return { invite };
}

export async function POST(request) {
  if (!allow(`invitation:${clientIp(request)}`, 30, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  try {
    const body = await readJson(request);
    const r = await inviteFromLink(body?.invite);
    if (r.error) return json({ error: r.error }, r.status);
    const { title, startsAt, minutes, name } = r.invite;
    return json({ title, startsAt, minutes, name });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
