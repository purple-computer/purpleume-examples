// GET /api/stage: the questions on stage, for a page that joins late.
import { stage } from '../lib/webinar';

export default defineWebinarHandler(async () => ({ status: 200, body: { questions: await stage(useKv(), webinarSettings().room) } }));
