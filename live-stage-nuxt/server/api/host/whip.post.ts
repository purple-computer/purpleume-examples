// POST /api/host/whip: the settings for broadcasting from OBS over WHIP. The
// bearer token is the stream key. Signed-in host only.
import { WHIP_HOURS, WHIP_SERVER, whipToken } from '../../lib/tokens';

export default defineLiveStageHandler(async (event) => {
  requireHost(event);
  await limit(event, 'host', 'whip', 10, 60);
  return { server: WHIP_SERVER, token: whipToken(useAccessToken(), roomName()), hours: WHIP_HOURS };
});
