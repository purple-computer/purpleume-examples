import { handle, isHost, json, showEvent, store } from '@/lib/server';

// GET /api/host/summary: tickets sold and held, for the performer's page.
export async function GET() {
  return handle(async () => {
    if (!(await isHost())) return json({ error: 'sign in as the performer' }, 401);
    const event = showEvent();
    const { paid, held } = await store().counts(Date.now());
    return json({ title: event.title, capacity: event.capacity, paid, held });
  });
}
