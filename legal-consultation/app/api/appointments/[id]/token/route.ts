import { appointment, partyOf, timeWindow, visitorOf } from '@/lib/firm';
import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';

// POST /api/appointments/<id>/token: a token for the appointment's room.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    // purpleume:excerpt start
    const a = await appointment((await params).id);
    // Only the two people on the appointment: its client and its lawyer.
    const party = a && partyOf(visitorOf(request), a);
    if (!a || !party) return json({ error: 'no such appointment' }, 404);
    if (a.status !== 'confirmed') return json({ error: `this appointment is ${a.status}` }, 409);
    // Only around its time: from a few minutes before the start to the end of the slot.
    const when = timeWindow(a);
    if (when === 'early') return json({ error: 'the room opens 10 minutes before the start' }, 425);
    if (when === 'over') return json({ error: 'this appointment is over' }, 410);

    const token = accessToken().mint({
      room: a.room, // random, one per appointment: it reveals nothing about the matter
      identity: party.identity,
      name: party.name,
      ttl: 300, // to join; the lawyer or the end of the slot closes the room
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
    });
    return json({ token, end: a.end });
    // purpleume:excerpt end
  });
}
