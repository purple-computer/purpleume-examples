// POST /api/webhooks/purpleume: room.started and room.finished, for the times
// each visit really started and ended. Optional: the visits work without it.
import { handleWebhook } from '../../lib/webhook';

export default defineEventHandler(async (event) => {
  // The raw bytes as received: readBody() would parse and re-encode them, and
  // the signature would no longer match.
  const rawBody = (await readRawBody(event, false)) ?? new Uint8Array();
  const { status, note } = await handleWebhook(rawBody, getRequestHeaders(event), webhookSecret(), apiSecret(), useVisitStore());
  if (status >= 500) console.error(note);
  setResponseStatus(event, status);
  return null;
});
