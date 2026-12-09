// POST /api/vote {"key"}: one upvote per identity for a question on stage.
import { vote } from '../lib/webinar';

export default defineWebinarHandler(async (event, session) => vote(useKv(), useRest(), webinarSettings().room, session!, await readBody(event).catch(() => null)));
