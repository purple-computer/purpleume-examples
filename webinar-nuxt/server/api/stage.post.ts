// POST /api/stage {"key", "text", "asker"}: a presenter approves a question,
// and the server sends it to everyone on the topic "stage".
import { approve } from '../lib/webinar';

export default defineWebinarHandler(async (event, session) => approve(useKv(), useRest(), webinarSettings().room, session!, await readBody(event).catch(() => null)));
