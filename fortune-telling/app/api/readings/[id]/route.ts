import { handle, json, limited, readingFor, store, sweepSoon } from '@/lib/server';
import { readingView } from '@/lib/views';

// GET /api/readings/<id>?as=client|reader: the reading's status and the
// minutes so far. The pages ask every few seconds; each request also lets
// the server move readings on (end them when their minutes are used up,
// charge them once they have ended).
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const slow = await limited(request, null, 'status', 120, 60);
    if (slow) return slow;
    sweepSoon();
    const found = await readingFor((await params).id, new URL(request.url).searchParams.get('as'));
    if (!found) return json({ error: 'no such reading' }, 404);
    const presences = await store().presences(found.reading.id);
    return json(readingView(found.reading, presences, found.role, Date.now()));
  });
}
