// POST /api/leave-stage: a guest steps off the stage by themselves.
import { sendToAudience } from '../lib/stage';

export default defineLiveStageHandler(async (event) => {
  const id = viewerId(event, false);
  if (!id) return;
  await limit(event, id, 'leave', 10, 60);
  await sendToAudience(useStore(), usePurpleume(), id, roomName());
});
