import { appointments, clientIdentity, lawyerIdentity, lawyerOf, timeWindow, visitorOf, type Appointment } from '@/lib/firm';
import { endOverdue } from '@/lib/close';
import { handle, json } from '@/lib/http';
import { notFound, rest } from '@/lib/purpleume';

/** Who is in the appointment's room now, from the REST API. */
async function presence(a: Appointment) {
  const people = { client: false, lawyer: false, others: 0 };
  if (a.status !== 'confirmed' || timeWindow(a) !== 'open') return people;
  try {
    for await (const p of rest().participants.listAll(a.room)) {
      if (p.identity === clientIdentity(a.client)) people.client = true;
      else if (p.identity === lawyerIdentity(a.lawyer)) people.lawyer = true;
      else people.others += 1;
    }
  } catch (err) {
    // not_found: the room has not started, nobody is in it.
    if (!notFound(err)) throw err;
  }
  return people;
}

// GET /api/firm/today: pending appointments to review, and the coming
// appointments with who has joined. Ends the appointments whose slot is over.
export async function GET(request: Request) {
  return handle(async () => {
    const v = visitorOf(request);
    if (v?.role !== 'lawyer') return json({ error: 'firm only' }, 403);
    await endOverdue();
    const all = await appointments();
    const view = (a: Appointment) => ({ id: a.id, lawyer: lawyerOf(a.lawyer)!.name, mine: a.lawyer === v.lawyer, area: a.area, start: a.start, end: a.end, clientName: a.clientName, matter: a.matter, status: a.status });
    const soon = all.filter((a) => a.status === 'confirmed' && a.start < Date.now() + 86_400_000).sort((x, y) => x.start - y.start);
    return json({
      me: lawyerOf(v.lawyer)!.name,
      pending: all.filter((a) => a.status === 'pending').map(view),
      today: await Promise.all(soon.map(async (a) => ({ ...view(a), window: timeWindow(a), present: await presence(a) }))),
    });
  });
}
