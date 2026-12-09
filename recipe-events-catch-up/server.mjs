// For your computer and for Railway: one process that catches up when it
// starts and then every POLL_INTERVAL_SECONDS, and serves the same functions
// as Vercel (api/webhook.js, api/catch-up.js). Only Node's own modules.
import { createServer } from 'node:http';

import { BodyTooLargeError, readRawBody } from '@purpleume/server';

import * as catchUpRoute from './api/catch-up.js';
import * as webhook from './api/webhook.js';
import { catchUp } from './lib/catch-up.js';
import { handleEvent } from './lib/handle-event.js';
import { purpleume } from './lib/purpleume.js';
import { store } from './lib/store.js';

const routes = { '/api/webhook': webhook, '/api/catch-up': catchUpRoute };
const port = Number(process.env.PORT || 3000);
const interval = Math.max(10, Number(process.env.POLL_INTERVAL_SECONDS || 300));
const once = process.argv.includes('--once');

if (!process.env.UPSTASH_REDIS_REST_URL && !process.env.KV_REST_API_URL) {
  console.warn('No Redis configured: the position and the handled ids are kept in memory and forgotten on restart.');
}

async function runOnce() {
  try {
    const result = await catchUp({ client: purpleume(), store: store(), handle: handleEvent });
    console.log(JSON.stringify({ event: 'catch_up', ...result }));
  } catch (err) {
    console.error(`catch-up failed: ${err.code ?? err.message}`);
    if (once) process.exitCode = 1;
  }
}

if (once) {
  // npm run catch-up: one run, then exit.
  await runOnce();
} else {
  const server = createServer(async (req, res) => {
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { 'content-type': type, ...extra });
      res.end(body);
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/healthz') return send(200, 'text/plain', 'ok');
      const route = routes[url.pathname];
      if (!route) return send(404, 'text/plain', 'POST purpleUMe webhooks to /api/webhook\n');
      const handler = route[req.method];
      if (!handler) return send(405, 'application/json', '{"error":"method not allowed"}');
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      // The body exactly as it arrived, at most 1 MiB: the signature covers these bytes.
      const body = req.method === 'POST' ? await readRawBody(req, 1024 * 1024) : undefined;
      const response = await handler(new Request(url, { method: req.method, headers, body }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (err) {
      if (err instanceof BodyTooLargeError) return send(413, 'application/json', '{"error":"too large"}');
      console.error(err);
      send(500, 'application/json', '{"error":"internal error"}');
    }
  });
  server.listen(port, () => console.log(`Webhook endpoint: http://localhost:${port}/api/webhook; catching up every ${interval} s`));
  if (process.env.PURPLEUME_API_SECRET) {
    await runOnce();
    setInterval(runOnce, interval * 1000).unref();
  } else {
    console.warn('PURPLEUME_API_SECRET is not set: no catch-up runs (see .env.example).');
  }
}
