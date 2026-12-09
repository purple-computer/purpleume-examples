// The consultant's slots. Every handler checks the consultant's cookie first.
import { HttpAnswer, answer, bodyOf, closeEndedRoomsSoon, currency, limit, requireConsultant, store } from '#lib/server/consultation.ts';
import { slotError } from '#lib/server/rules.ts';
import { newId } from '#lib/server/store.ts';
import { consultantSlots } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

// GET: every slot that has not ended, with its booking.
export const GET: RequestHandler = (event) =>
  answer(async () => {
    requireConsultant(event.cookies);
    await limit(event, null, 'consultant', 120, 60);
    await closeEndedRoomsSoon();
    const now = Date.now();
    return { body: { slots: consultantSlots(await store().slots(now), currency(), now) } };
  });

// POST {"start": "<ISO 8601>", "minutes": 30, "price": 3000}: publishes a slot. The price is in cents.
export const POST: RequestHandler = (event) =>
  answer(async () => {
    requireConsultant(event.cookies);
    await limit(event, null, 'consultant', 120, 60);
    const body = await bodyOf(event.request);
    const input = { start: Date.parse(String(body.start)), minutes: Number(body.minutes), price: Number(body.price) };
    const error = slotError(input, Date.now());
    if (error) throw new HttpAnswer(400, error);
    const slot = { id: newId(), start: input.start, end: input.start + input.minutes * 60_000, price: input.price, bookingId: null };
    if ((await store().addSlot(slot)) === 'overlap') throw new HttpAnswer(409, 'This slot overlaps another one.');
    return { status: 201, body: { id: slot.id } };
  });
