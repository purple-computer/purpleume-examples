import { token } from '../lib/show';

// POST /api/token: a token for the show's room, for the visitor in the signed
// cookie. The page calls it to join, and the SDK again (getToken) when it
// reconnects.
export default defineShopHandler((event) => answer(event, token(useAccessToken(), useShow().room, sessionOf(event))));
