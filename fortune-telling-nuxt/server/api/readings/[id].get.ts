import { readingView } from '../../lib/views';

// GET /api/readings/<id>?as=client|reader: the reading's status and the
// minutes so far. The pages ask every few seconds; each request also lets
// the server move readings on (end them when their minutes are used up,
// charge them once they have ended).
export default defineFortuneHandler(async (event) => {
  const slow = await limited(event, null, 'status', 120, 60);
  if (slow) return answer(event, slow);
  sweepSoon(event);
  const found = await readingFor(event);
  if (!found) return answer(event, { status: 404, body: { error: 'no such reading' } });
  const presences = await useStore().presences(found.reading.id);
  return readingView(found.reading, presences, found.role, Date.now());
});
