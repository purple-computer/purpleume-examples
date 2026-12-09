// POST /api/host/control {"action"}: pause or resume the queue, or end the current turn now.
import { current, endTurn, setPaused } from '../../lib/meeting';

export default defineFanMeetingHandler(async (event) => {
  requireHost(event);
  const action = (((await readBody(event).catch(() => null)) ?? {}) as Record<string, unknown>).action;
  const booth = useBooth();
  if (action === 'pause' || action === 'resume') {
    await setPaused(booth.store, action === 'pause');
    return { paused: action === 'pause' };
  }
  if (action === 'end') {
    const turn = await current(booth.store);
    if (!turn) throw new HttpAnswer(404, 'nobody is on a turn');
    await endTurn(booth, turn);
    return { ended: turn.id };
  }
  throw new HttpAnswer(400, 'action: pause, resume or end');
});
