import { guestIdentity, requestById, stayOf, visitorOf } from '@/lib/desk';
import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';

export const TTL = 300;

// POST /api/guest/<code>/token: the guest's token for the call, once the
// concierge has answered their request.
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await params;
    // purpleume:excerpt start
    const visitor = visitorOf(request);
    if (visitor?.role !== 'guest') return json({ error: 'ask for the concierge first' }, 401);
    const req = await requestById(visitor.request);
    // The code on the card must still belong to a current stay: after
    // checkout, the card in the room reaches nobody.
    if (!req || req.code !== code || !(await stayOf(code))) return json({ error: 'this request has ended' }, 410);
    if (req.status === 'done') return json({ error: 'this request has ended' }, 410);
    // The queue is this check: no room name and no token until the concierge answers.
    if (req.status !== 'answered' || !req.room) return json({ error: 'the concierge has not answered yet' }, 409);

    const token = accessToken().mint({
      room: req.room, // one room per call, made when the concierge answered
      identity: guestIdentity(req.id),
      name: `Room ${req.hotelRoom}`,
      ttl: TTL,
      // A voice call carries the microphone only, so the camera cannot be
      // turned on by mistake. The guest receives the desk's notes without
      // the message grant.
      grants: { publish: true, subscribe: true, sources: req.video ? ['camera', 'microphone'] : ['microphone'], message: false },
    });
    return json({ token, video: req.video });
    // purpleume:excerpt end
  });
}
