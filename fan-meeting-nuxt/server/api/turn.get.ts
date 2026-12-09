// GET /api/turn: the fan's place in the queue, or their turn. Moves the event on.
import { queued, tick } from '../lib/meeting';

export default defineFanMeetingHandler(async (event) => {
  const booth = useBooth();
  if (!(await ticketOf(event, booth.store))) throw new HttpAnswer(401, 'redeem a ticket first');
  await tick(booth);
  const t = (await ticketOf(event, booth.store))!;
  const position = (await queued(booth.store)).findIndex((q) => q.id === t.id) + 1;
  return { status: t.status, name: t.name, position, turnSeconds: t.turnSeconds, endsAt: t.endsAt, now: Date.now() };
});
