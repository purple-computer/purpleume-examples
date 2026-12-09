// POST /api/token {"invite", "name", "seat"?}: a connection token for the
// party's room, and the party's video. The page calls it to join, and the SDK
// calls it again (getToken) when it reconnects.
import { issue } from '../lib/party';

export default definePartyHandler((_event, body, apiSecret) => issue(useAccessToken(apiSecret), apiSecret, body));
