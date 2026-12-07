import { handle, isConsultant, json, store } from '@/lib/server';

// DELETE /api/consultant/slots/<id>: removes a slot that nobody has booked.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!(await isConsultant())) return json({ error: 'sign in first' }, 401);
    const result = await store().deleteSlot((await params).id, Date.now());
    if (result === 'missing') return json({ error: 'no such slot' }, 404);
    if (result === 'booked') return json({ error: 'This slot is booked.' }, 409);
    return new Response(null, { status: 204 });
  });
}
