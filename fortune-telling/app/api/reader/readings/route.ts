import { handle, isReader, json, store, sweepSoon } from '@/lib/server';
import { readerListItem } from '@/lib/views';

// GET /api/reader/readings: the newest readings, for the reader's page.
export async function GET() {
  return handle(async () => {
    if (!(await isReader())) return json({ error: 'not signed in' }, 401);
    sweepSoon();
    const readings = (await store().recent(30)).filter((r) => r.status !== 'pending' && r.status !== 'expired');
    return json({ readings: readings.map(readerListItem) });
  });
}
