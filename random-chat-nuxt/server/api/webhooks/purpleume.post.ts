import { receiveWebhook } from '../../lib/moderation';

// POST /api/webhooks/purpleume: events from purpleUMe. Optional: without it
// flagged video is still blurred or blocked by purpleUMe, and people can still
// report each other.
export default defineRandomChatHandler(async (event) => {
  // The raw bytes as received: readBody() would parse and re-encode them, and
  // the signature would no longer match.
  const rawBody = (await readRawBody(event, false)) ?? new Uint8Array();
  const status = await receiveWebhook(rawBody, getRequestHeaders(event), webhookSecret(), useStore(), usePurpleume());
  setResponseStatus(event, status);
  return null;
});
