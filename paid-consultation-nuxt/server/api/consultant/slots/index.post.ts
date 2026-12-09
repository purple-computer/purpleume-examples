// POST /api/consultant/slots {"start": "<ISO 8601>", "minutes": 30, "price": 3000}
// publishes a slot. The price is in cents.
import { slotError } from '../../../lib/rules';
import { newId } from '../../../lib/store';

export default defineConsultationHandler(async (event) => {
  requireConsultant(event);
  await limit(event, null, 'consultant', 120, 60);
  const body = ((await readBody(event).catch(() => null)) ?? {}) as Record<string, unknown>;
  const input = { start: Date.parse(String(body.start)), minutes: Number(body.minutes), price: Number(body.price) };
  const error = slotError(input, Date.now());
  if (error) throw new HttpAnswer(400, error);
  const slot = { id: newId(), start: input.start, end: input.start + input.minutes * 60_000, price: input.price, bookingId: null };
  if ((await useStore().addSlot(slot)) === 'overlap') throw new HttpAnswer(409, 'This slot overlaps another one.');
  setResponseStatus(event, 201);
  return { id: slot.id };
});
