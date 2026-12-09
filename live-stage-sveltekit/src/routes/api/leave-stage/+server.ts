// POST /api/leave-stage: a guest steps off the stage by themselves.
import { endpoint, limit, purpleume, roomName, store, viewerId } from '#lib/server/live-stage.ts';
import { sendToAudience } from '#lib/server/stage.ts';

export const POST = endpoint(async (event) => {
  const id = viewerId(event.cookies, false);
  if (!id) return;
  await limit(event, id, 'leave', 10, 60);
  await sendToAudience(store(), purpleume(), id, roomName());
});
