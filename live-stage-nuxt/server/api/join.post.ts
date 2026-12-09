// POST /api/join {name}: a viewer starts watching. The answer carries a token
// for the room; the server decides the room, the identity and what the token
// allows (view-only, unless the host has brought this viewer on stage).
import { cleanName } from '../lib/session';
import { viewerToken } from '../lib/tokens';

export default defineLiveStageHandler(async (event) => {
  const id = viewerId(event, true)!;
  await limit(event, id, 'join', 20, 60);
  const viewer = await useStore().touch(id, cleanName((await jsonBody(event)).name));
  return { state: viewer.state, token: viewerToken(useAccessToken(), viewer, roomName()) };
});
