// Ending appointments: the status first, so nobody gets a new token, then the
// room, which disconnects both sides.
import { appointments, setStatus, type Appointment } from './firm';
import { notFound, rest } from './purpleume';

export async function endAppointment(id: string): Promise<Appointment | null> {
  const ended = await setStatus(id, ['confirmed'], 'ended');
  if (ended) {
    try {
      await rest().rooms.close(ended.room);
    } catch (err) {
      // not_found: nobody was in the room, or both had left.
      if (!notFound(err)) throw err;
    }
  }
  return ended;
}

/** Ends the confirmed appointments whose slot is over. The firm's page runs it on every refresh. */
export async function endOverdue(now = Date.now()): Promise<Appointment[]> {
  const over = (await appointments()).filter((a) => a.status === 'confirmed' && now >= a.end);
  const ended: Appointment[] = [];
  for (const a of over) {
    const e = await endAppointment(a.id);
    if (e) ended.push(e);
  }
  return ended;
}
