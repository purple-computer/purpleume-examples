// POST /api/host/token: the host's token for the browser, to go live with the
// camera and to watch the stage. Signed-in host only.
import { accessToken, endpoint, limit, requireHost, roomName } from '#lib/server/live-stage.ts';
import { hostToken } from '#lib/server/tokens.ts';

export const POST = endpoint(async (event) => {
  requireHost(event.cookies);
  await limit(event, 'host', 'host-token', 30, 60);
  return { token: hostToken(accessToken(), roomName()) };
});
