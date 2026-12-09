// POST /api/participant {"room", "identity", "action"}: act on one person.
//   remove   disconnect them (reason kicked); they may join again
//   ban      disconnect them and keep the identity out of this room until its
//            current tokens expire (reason banned)
//   mute     stop forwarding their microphone, until the room closes
//   unmute   lift that mute; only the server can
// Console only.
import { adminOnly, audit, BadInput, identityOf, roomOf } from '../lib/admin.js';
import { json } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';

export async function POST(request) {
  return adminOnly(request, async (body) => {
    const room = roomOf(body);
    const identity = identityOf(body);
    // purpleume:excerpt start
    const api = purpleume().participants;
    switch (body.action) {
      case 'remove':
        await api.remove(room, identity);
        break;
      case 'ban':
        // Their tokens for this room stop working; your app decides whether
        // to mint them new ones.
        await api.remove(room, identity, { ban: true });
        break;
      case 'mute':
      case 'unmute':
        // A server mute holds for this identity and source until the room
        // closes, even if they publish again or rejoin.
        await api.mute(room, identity, { muted: body.action === 'mute', sources: ['microphone'] });
        break;
      default:
        throw new BadInput('action: remove, ban, mute or unmute');
    }
    audit(request, body.action, { room, identity });
    return new Response(null, { status: 204 });
    // purpleume:excerpt end
  });
}
