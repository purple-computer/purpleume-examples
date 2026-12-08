// For your computer and for Railway: runs the same function as Vercel
// (api/webhook.js) on POST /api/webhook. Only Node's own modules.
import { createServer } from 'node:http';

import { BodyTooLargeError, readRawBody } from '@purpleume/server';

import { POST as webhook } from './api/webhook.js';

const port = Number(process.env.PORT || 3000);

if (!process.env.PURPLEUME_WEBHOOK_SECRET) console.warn('PURPLEUME_WEBHOOK_SECRET is not set: deliveries will get 500 (see .env.example).');
if (!process.env.UPSTASH_REDIS_REST_URL && !process.env.KV_REST_API_URL) {
  console.warn('No Redis configured: processed event ids are kept in memory and forgotten on restart.');
}

const server = createServer(async (req, res) => {
  const send = (status, type, body, extra = {}) => {
    res.writeHead(status, { 'content-type': type, ...extra });
    res.end(body);
  };
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/healthz') return send(200, 'text/plain', 'ok');
    if (path === '/api/webhook') {
      if (req.method !== 'POST') return send(405, 'application/json', '{"error":"use POST"}', { allow: 'POST' });
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      // The body exactly as it arrived, at most 1 MiB.
      const body = await readRawBody(req, 1024 * 1024);
      const response = await webhook(new Request(new URL(req.url, 'http://localhost'), { method: 'POST', headers, body }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    send(404, 'text/plain', 'POST purpleUMe webhooks to /api/webhook\n');
  } catch (err) {
    if (err instanceof BodyTooLargeError) return send(413, 'application/json', '{"error":"too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Webhook endpoint: http://localhost:${port}/api/webhook`));
