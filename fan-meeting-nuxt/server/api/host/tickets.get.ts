// GET /api/host/tickets: the tickets issued, with their links and status.
import { ticketById, type Ticket } from '../../lib/meeting';

export default defineFanMeetingHandler(async (event) => {
  requireHost(event);
  const { store } = useBooth();
  const ids = (await store.list('tickets')).slice(-100);
  const tickets = (await Promise.all(ids.map((id) => ticketById(store, id)))).filter((t): t is Ticket => t !== null);
  const origin = getRequestURL(event).origin;
  return { tickets: tickets.map((t) => ({ id: t.id, link: `${origin}/?code=${t.code}`, status: t.status, name: t.name, turnSeconds: t.turnSeconds })) };
});
