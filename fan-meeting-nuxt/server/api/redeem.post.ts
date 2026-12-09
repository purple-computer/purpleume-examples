// POST /api/redeem {"code", "name"}: a ticket joins the queue.
import { redeem, ticketByCode } from '../lib/meeting';
import { cleanText } from '../lib/text';

export default defineFanMeetingHandler(async (event) => {
  const body = ((await readBody(event).catch(() => null)) ?? {}) as Record<string, unknown>;
  const { store } = useBooth();
  const t = await ticketByCode(store, body.code);
  if (!t) throw new HttpAnswer(404, 'This ticket is not valid.');
  if (t.status === 'used') throw new HttpAnswer(410, 'This ticket has been used.');
  if (t.status === 'unused') {
    const name = cleanText(body.name, 30);
    if (!name) throw new HttpAnswer(400, 'type the name the talent will see');
    await redeem(store, t, name);
  }
  // Already queued: the same ticket opened again, on this or another device.
  setTicketCookie(event, t.code);
  return { ok: true };
});
