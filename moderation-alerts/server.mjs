// For your computer and for Railway: runs the same function as Vercel
// (api/webhook.js) behind Node's own HTTP server.
import { createServer } from 'node:http';

import { BodyTooLargeError, readRawBody } from '@purpleume/server';

import * as webhook from './api/webhook.js';

const port = Number(process.env.PORT || 3000);

for (const name of ['PURPLEUME_WEBHOOK_SECRET', 'ALERT_WEBHOOK_URL']) {
  if (!process.env[name]) console.warn(`${name} is not set (see .env.example).`);
}
if (!process.env.UPSTASH_REDIS_REST_URL && !process.env.KV_REST_API_URL) {
  console.warn('No Redis configured: handled event ids and room windows are kept in memory and forgotten on restart.');
}

const server = createServer(async (req, res) => {
  const send = (status, type, body, extra = {}) => {
    res.writeHead(status, { 'content-type': type, ...extra });
    res.end(body);
  };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') return send(200, 'text/plain', 'ok');
    if (url.pathname !== '/api/webhook') return send(404, 'text/plain', 'POST purpleUMe webhooks to /api/webhook\n');
    if (req.method !== 'POST') return send(405, 'application/json', '{"error":"method not allowed"}', { allow: 'POST' });
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    // The body exactly as it arrived, at most 1 MiB: the signature covers these bytes.
    const body = await readRawBody(req, 1024 * 1024);
    const response = await webhook.POST(new Request(url, { method: 'POST', headers, body }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    if (err instanceof BodyTooLargeError) return send(413, 'application/json', '{"error":"too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Webhook endpoint: http://localhost:${port}/api/webhook`));
