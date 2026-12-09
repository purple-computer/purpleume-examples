// POST /api/webhooks: participant.joined and participant.left from purpleUMe.
// Optional: the call works without it. Add the endpoint in the dashboard with
// the URL https://<your host>/api/webhooks and set PURPLEUME_WEBHOOK_SECRET.
import { receive } from '../lib/webhooks';

export default defineEventHandler(async (event) => {
  // The raw bytes as received: readBody() would parse and re-encode them, and
  // the signature would no longer match.
  const rawBody = (await readRawBody(event, false)) ?? new Uint8Array();
  const status = receive(rawBody, getRequestHeaders(event), purpleumeSecrets().webhookSecret);
  setResponseStatus(event, status);
  return null;
});
