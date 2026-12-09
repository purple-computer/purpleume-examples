import { randomUUID } from 'node:crypto';

import { handle, json } from '@/lib/http';
import { byCode, closedReason, GRANTS, guestPrefix, identityOfSeat, seatFor } from '@/lib/invites';
import { kv } from '@/lib/kv';
import { accessToken } from '@/lib/purpleume';

const NAME_MAX = 40;

// POST /api/join {"code", "name", "seat"?}: a token for one guest of one link.
// The page calls it to join and again (with the seat) on every reconnect, so
// a revoked or expired link stops letting people back in.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { code?: unknown; name?: unknown; seat?: unknown } | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    // eslint-disable-next-line no-control-regex
    if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) return json({ error: `name: 1 to ${NAME_MAX} characters` }, 400);

    // purpleume:excerpt start
    const invite = typeof body?.code === 'string' ? await byCode(kv(), body.code) : null;
    if (!invite) return json({ error: 'This link is not valid.' }, 404);
    const closed = closedReason(invite);
    if (closed) return json({ error: closed === 'revoked' ? 'This link was revoked.' : 'This link has expired.' }, 410);

    let identity: string | null;
    if (body?.seat !== undefined) {
      // A reconnect: the same guest, counted once already.
      identity = identityOfSeat(invite, body.seat);
      if (!identity) return json({ error: 'seat: not for this link' }, 400);
    } else {
      // A new guest. The counter goes up in one step, so two guests at once
      // cannot both take the last place.
      if ((await kv().incr(`guests:${invite.id}`)) > invite.maxGuests) return json({ error: 'This link has been used by as many guests as it allows.' }, 403);
      identity = `${guestPrefix(invite)}${randomUUID().slice(0, 8)}`;
    }

    const token = accessToken().mint({
      room: invite.room,
      identity,
      name,
      ttl: 300, // seconds to join; reconnects ask again
      grants: GRANTS[invite.kind], // a watch-only link mints publish: false
    });
    return json({ token, seat: seatFor(invite.room, identity), kind: invite.kind });
    // purpleume:excerpt end
  });
}
