// POST /api/host/tickets {"count", "turnSeconds"}: issues tickets. Stands in for your checkout.
import { issueTickets } from '../../lib/meeting';

export default defineFanMeetingHandler(async (event) => {
  requireHost(event);
  const body = ((await readBody(event).catch(() => null)) ?? {}) as Record<string, unknown>;
  const count = Number(body.count);
  const turnSeconds = Number(body.turnSeconds);
  if (!Number.isInteger(count) || count < 1 || count > 50) throw new HttpAnswer(400, 'count: 1 to 50');
  if (!Number.isInteger(turnSeconds) || turnSeconds < 15 || turnSeconds > 600) throw new HttpAnswer(400, 'turnSeconds: 15 to 600');
  const tickets = await issueTickets(useBooth().store, count, turnSeconds);
  return { issued: tickets.length };
});
