// POST /api/join {name}: a viewer starts watching. The answer carries a token
// for the room; the server decides the room, the identity and what the token
// allows (view-only, unless the host has brought this viewer on stage).
import { accessToken, endpoint, jsonBody, limit, roomName, store, viewerId } from '#lib/server/live-stage.ts';
import { cleanName } from '#lib/server/session.ts';
import { viewerToken } from '#lib/server/tokens.ts';

export const POST = endpoint(async (event) => {
  const id = viewerId(event.cookies, true)!;
  await limit(event, id, 'join', 20, 60);
  const viewer = await store().touch(id, cleanName((await jsonBody(event.request)).name));
  return { state: viewer.state, token: viewerToken(accessToken(), viewer, roomName()) };
});
