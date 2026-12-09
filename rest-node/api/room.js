// POST /api/room {"room", "action": "close"}: disconnect everyone (reason
// room_closed). The name can be opened again by anyone with a valid token.
// POST /api/room {"room", "action": "message", "text"}: an announcement to
// everyone whose page connected with messages: true, without a sender. It is
// not stored: whoever joins later does not get it. Console only.
import { adminOnly, audit, BadInput, roomOf } from '../lib/admin.js';
import { purpleume } from '../lib/purpleume.js';

export const TEXT_MAX = 500;

export async function POST(request) {
  return adminOnly(request, async (body) => {
    const room = roomOf(body);
    if (body.action === 'close') {
      await purpleume().rooms.close(room);
    } else if (body.action === 'message') {
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text || [...text].length > TEXT_MAX) throw new BadInput(`text: 1 to ${TEXT_MAX} characters`);
      await purpleume().rooms.sendMessage(room, { payload: text, topic: 'announcements' });
    } else {
      throw new BadInput('action: close or message');
    }
    audit(request, body.action, { room });
    return new Response(null, { status: 204 });
  });
}
