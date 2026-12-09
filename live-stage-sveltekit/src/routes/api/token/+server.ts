// POST /api/token: a new token for the viewer, for what they are now: in the
// audience or on stage. The page asks for it when it moves between the two,
// and the SDK asks for it (getToken) when it has to reconnect after the first
// token's 10 minutes are over.
import { accessToken, endpoint, joinedViewer, limit, roomName, store } from '#lib/server/live-stage.ts';
import { viewerToken } from '#lib/server/tokens.ts';

export const POST = endpoint(async (event) => {
  const id = joinedViewer(event.cookies);
  await limit(event, id, 'token', 30, 60);
  const viewer = await store().touch(id);
  return { state: viewer.state, token: viewerToken(accessToken(), viewer, roomName()) };
});
