// POST /api/host/whip: the settings for broadcasting from OBS over WHIP. The
// bearer token is the stream key. Signed-in host only.
import { accessToken, endpoint, limit, requireHost, roomName } from '#lib/server/live-stage.ts';
import { WHIP_HOURS, WHIP_SERVER, whipToken } from '#lib/server/tokens.ts';

export const POST = endpoint(async (event) => {
  requireHost(event.cookies);
  await limit(event, 'host', 'whip', 10, 60);
  return { server: WHIP_SERVER, token: whipToken(accessToken(), roomName()), hours: WHIP_HOURS };
});
