import { questionOf, viewerId } from '@/lib/ama';
import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';

// POST /api/questions/vote {"id"}: one vote per viewer per approved question.
export async function POST(request: Request) {
  return handle(async () => {
    const voter = viewerId(request);
    if (!voter) return json({ error: 'open the page first' }, 401);
    const id = (await body(request)).id;
    const store = kv();
    const q = typeof id === 'string' ? await questionOf(store, id) : null;
    if (!q || q.state !== 'approved') return json({ error: 'no such question' }, 404);
    // Set only when absent, so two clicks at once count once.
    if (!(await store.add(`vote:${q.id}:${voter}`, 1))) return json({ error: 'you already voted for this question' }, 409);
    await store.append(`voted:${voter}`, q.id);
    return json({ votes: await store.incr(`votes:${q.id}`) });
  });
}
