// POST /api/me: where the viewer is now (audience, raised or stage). The page
// asks every 2 seconds while the hand is up, which also tells the server that
// the page is still open.
import { endpoint, joinedViewer, limit, store } from '#lib/server/live-stage.ts';

export const POST = endpoint(async (event) => {
  const id = joinedViewer(event.cookies);
  await limit(event, id, 'me', 60, 60);
  return { state: (await store().touch(id)).state };
});
