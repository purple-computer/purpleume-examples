import { endReading } from '../../../lib/sweep';

// POST /api/readings/<id>/end?as=client|reader: either side ends the reading.
// The server closes the room, and charges the minutes shortly after, once
// the last webhooks are in. Before anyone joined, this cancels the reading
// and releases the hold on the card.
export default defineFortuneHandler(async (event) => {
  const found = await readingFor(event);
  if (!found) return answer(event, { status: 404, body: { error: 'no such reading' } });
  const reason = found.role === 'reader' ? 'ended_by_reader' : 'ended_by_client';
  const ended = await endReading(useStore(), { closeRoom }, found.reading, reason, Date.now());
  sweepSoon(event);
  return { ended };
});
