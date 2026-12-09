// For your computer and for Railway: serves the admin page and runs the same
// functions as Vercel (api/webhook.js, api/alert.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { BodyTooLargeError, readRawBody } from '@purpleume/server';

import * as alert from './api/alert.js';
import * as webhook from './api/webhook.js';

const routes = { '/api/webhook': webhook, '/api/alert': alert };
const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Railway does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';

for (const name of ['PURPLEUME_WEBHOOK_SECRET', 'ADMIN_PASSCODE']) {
  if (!process.env[name]) console.warn(`${name} is not set (see .env.example).`);
}
if (!process.env.UPSTASH_REDIS_REST_URL && !process.env.KV_REST_API_URL) {
  console.warn('No Redis configured: handled event ids and the open alert are kept in memory and forgotten on restart.');
}

const server = createServer(async (req, res) => {
  const send = (status, type, body, extra = {}) => {
    res.writeHead(status, { 'content-type': type, ...extra });
    res.end(body);
  };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') return send(200, 'text/plain', 'ok');
    const route = routes[url.pathname];
    if (route) {
      const handler = route[req.method];
      if (!handler) return send(405, 'application/json', '{"error":"method not allowed"}', { allow: ['GET', 'POST'].filter((m) => route[m]).join(', ') });
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const forwarded = trustProxy ? (req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
      headers.set('x-forwarded-for', forwarded || (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''));
      // The body exactly as it arrived, at most 1 MiB: the signature covers these bytes.
      const body = req.method === 'POST' ? await readRawBody(req, 1024 * 1024) : undefined;
      const response = await handler(new Request(url, { method: req.method, headers, body }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return send(200, 'text/html; charset=utf-8', await readFile(new URL('public/index.html', import.meta.url)));
    }
    send(404, 'text/plain', 'POST purpleUMe webhooks to /api/webhook\n');
  } catch (err) {
    if (err instanceof BodyTooLargeError) return send(413, 'application/json', '{"error":"too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Webhook endpoint: http://localhost:${port}/api/webhook, admin page: http://localhost:${port}/`));
