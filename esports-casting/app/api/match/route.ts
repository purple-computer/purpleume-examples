import { currentMatch } from '@/lib/event';
import { handle, json } from '@/lib/http';

// GET /api/match: the match on air. Every page asks every few seconds and
// joins the new room when the producer switches matches.
export async function GET() {
  return handle(async () => {
    const match = await currentMatch();
    return json({ match: match && { name: match.name, room: match.room } });
  });
}
