// POST /api/token {"link", "name", "seat"?}: a connection token for the
// lesson's room, as the tutor or the student. The page calls it to join, and
// the SDK calls it again (getToken) when it reconnects.
import { issueToken } from '../lib/lessons';

export default defineLessonHandler((body, secret) => issueToken(useAccessToken(secret), secret, body));
