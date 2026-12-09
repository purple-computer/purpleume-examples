import { readerListItem } from '../../lib/views';

// GET /api/reader/readings: the newest readings, for the reader's page.
export default defineFortuneHandler(async (event) => {
  if (!isReader(event)) return answer(event, { status: 401, body: { error: 'not signed in' } });
  sweepSoon(event);
  const readings = (await useStore().recent(30)).filter((r) => r.status !== 'pending' && r.status !== 'expired');
  return { readings: readings.map(readerListItem) };
});
