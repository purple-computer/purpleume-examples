import { GUIDE_IDENTITY, speakers, tour, visitorIdentity, visitorOf } from '@/lib/tours';
import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';

// POST /api/tours/<id>/token: a token for the tour's room. The guide streams;
// a ticket holder of this tour watches and asks; an invited visitor may speak.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const t = await tour((await params).id);
    const v = visitorOf(request);
    if (!t) return json({ error: 'no such tour' }, 404);
    // purpleume:excerpt start
    if (v?.role === 'guide') {
      const token = accessToken().mint({
        room: t.room,
        identity: GUIDE_IDENTITY,
        name: 'Guide',
        ttl: 600,
        grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
      });
      return json({ token, identity: GUIDE_IDENTITY });
    }
    if (v?.role !== 'visitor' || v.tour !== t.id) return json({ error: 'show your ticket for this tour first' }, 401);
    const identity = visitorIdentity(v.seat);
    // Grants are fixed when a token is minted: an invited visitor joins again
    // with a token that allows the microphone (and nothing else).
    const speaker = (await speakers(t.id)).includes(v.seat);
    const token = accessToken().mint({
      room: t.room,
      identity,
      name: v.name,
      ttl: 600,
      // The message grant lets visitors send questions to the guide.
      grants: speaker
        ? { publish: true, subscribe: true, sources: ['microphone'], message: true }
        : { publish: false, subscribe: true, sources: [], message: true },
    });
    return json({ token, identity, speaker });
    // purpleume:excerpt end
  });
}
