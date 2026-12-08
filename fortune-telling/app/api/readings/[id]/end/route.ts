import { closeRoom, handle, json, readingFor, store, sweepSoon } from '@/lib/server';
import { endReading } from '@/lib/sweep';

// POST /api/readings/<id>/end?as=client|reader: either side ends the reading.
// The server closes the room, and charges the minutes shortly after, once
// the last webhooks are in. Before anyone joined, this cancels the reading
// and releases the hold on the card.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const found = await readingFor((await params).id, new URL(request.url).searchParams.get('as'));
    if (!found) return json({ error: 'no such reading' }, 404);
    const reason = found.role === 'reader' ? 'ended_by_reader' : 'ended_by_client';
    const ended = await endReading(store(), { closeRoom }, found.reading, reason, Date.now());
    sweepSoon();
    return json({ ended });
  });
}
