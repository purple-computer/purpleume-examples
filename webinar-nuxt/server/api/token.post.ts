// POST /api/token: a token for the webinar room, by the role in the session
// cookie. The page calls it to join, and the SDK calls it again (getToken)
// when it reconnects.
import { tokenFor } from '../lib/webinar';

export default defineWebinarHandler(async (_event, session) => tokenFor(useAccessToken(), webinarSettings().room, session!));
