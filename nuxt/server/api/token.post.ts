// POST /api/token {"room": "...", "name": "...", "seat"?: "..."}: a connection
// token for one room. The page calls it to join, and the SDK calls it again
// (getToken) when it reconnects.
import { allow, issue } from '../lib/tokens';

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  // getRequestIP with xForwardedFor: the platform's proxy (Vercel, Render) puts
  // the client first. Run the Node server directly on the internet and a
  // client could write that header itself.
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? 'unknown';
  if (!allow(ip)) {
    setResponseStatus(event, 429);
    return { error: 'too many requests, slow down' };
  }
  const { apiSecret } = purpleumeSecrets();
  if (!apiSecret) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    setResponseStatus(event, 500);
    return { error: 'Set PURPLEUME_API_SECRET on the server' };
  }
  const body = await readBody(event).catch(() => null);
  const answer = issue(useAccessToken(apiSecret), apiSecret, body);
  setResponseStatus(event, answer.status);
  return answer.body;
});
