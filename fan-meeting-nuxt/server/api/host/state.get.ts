// GET /api/host/state: the fan in their turn, the queue, and whether it is paused. Moves the event on.
import { isPaused, queued, tick, type Ticket } from '../../lib/meeting';

const fan = (t: Ticket) => ({ id: t.id, name: t.name, status: t.status, endsAt: t.endsAt });

export default defineFanMeetingHandler(async (event) => {
  requireHost(event);
  const booth = useBooth();
  const turn = await tick(booth);
  return {
    current: turn ? fan(turn) : null,
    queued: (await queued(booth.store)).map(fan),
    paused: await isPaused(booth.store),
    now: Date.now(),
  };
});
