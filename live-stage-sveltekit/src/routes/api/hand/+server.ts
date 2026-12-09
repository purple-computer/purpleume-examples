// POST /api/hand {raised}: raises or lowers the viewer's hand.
import { endpoint, joinedViewer, jsonBody, limit, store } from '#lib/server/live-stage.ts';

export const POST = endpoint(async (event) => {
  const id = joinedViewer(event.cookies);
  await limit(event, id, 'hand', 20, 60);
  const viewer = await store().setHand(id, (await jsonBody(event.request)).raised === true);
  return { state: viewer.state };
});
