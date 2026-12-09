// POST /api/host/token: the host's token for the browser, to go live with the
// camera and to watch the stage. Signed-in host only.
import { hostToken } from '../../lib/tokens';

export default defineLiveStageHandler(async (event) => {
  requireHost(event);
  await limit(event, 'host', 'host-token', 30, 60);
  return { token: hostToken(useAccessToken(), roomName()) };
});
