import { handle, isReader, json, store } from '@/lib/server';

/** The reader counts as available for this long after the last heartbeat. */
const HEARTBEAT_MS = 30_000;

// POST /api/reader/availability {"available": true|false}: the reader's page
// sends this every 10 seconds while the reader is waiting for clients.
// Clients can start a reading only while the reader is available.
export async function POST(request: Request) {
  return handle(async () => {
    if (!(await isReader())) return json({ error: 'not signed in' }, 401);
    const body = await request.json().catch(() => ({}));
    await store().readerHeartbeat(body.available === true ? Date.now() + HEARTBEAT_MS : 0);
    return json({ available: body.available === true });
  });
}
