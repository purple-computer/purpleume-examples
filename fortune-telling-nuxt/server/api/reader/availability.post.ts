/** The reader counts as available for this long after the last heartbeat. */
const HEARTBEAT_MS = 30_000;

// POST /api/reader/availability {"available": true|false}: the reader's page
// sends this every 10 seconds while the reader is waiting for clients.
// Clients can start a reading only while the reader is available.
export default defineFortuneHandler(async (event) => {
  if (!isReader(event)) return answer(event, { status: 401, body: { error: 'not signed in' } });
  const body = await readBody<{ available?: unknown }>(event).catch(() => null);
  const available = body?.available === true;
  await useStore().readerHeartbeat(available ? Date.now() + HEARTBEAT_MS : 0);
  return { available };
});
