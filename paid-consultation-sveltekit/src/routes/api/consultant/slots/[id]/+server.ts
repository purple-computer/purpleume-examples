// DELETE /api/consultant/slots/<id>: removes a slot that nobody has booked.
import { HttpAnswer, answer, requireConsultant, store } from '#lib/server/consultation.ts';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = ({ cookies, params }) =>
  answer(async () => {
    requireConsultant(cookies);
    const result = await store().deleteSlot(params.id, Date.now());
    if (result === 'missing') throw new HttpAnswer(404, 'no such slot');
    if (result === 'booked') throw new HttpAnswer(409, 'This slot is booked.');
    return { status: 204, body: null };
  });
