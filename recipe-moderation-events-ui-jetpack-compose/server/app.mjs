// The HTTP server around the token function: GET /healthz and POST
// /api/token, the same function as on Vercel (api/token.js). server.mjs
// starts it; the tests use it on a free port.
import { createServer } from 'node:http';

import { POST as token } from './api/token.js';

/** The Node request as a web Request. */
async function toRequest(req) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 16_384) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  return new Request(new URL(req.url, 'http://localhost'), { method: req.method, headers, body: Buffer.concat(chunks) });
}

export const app = () => createServer(async (req, res) => {
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/healthz') return send(200, 'ok', 'text/plain');
    if (path !== '/api/token') return send(404, '{"error":"not found"}');
    if (req.method !== 'POST') return send(405, '{"error":"use POST"}');
    const response = await token(await toRequest(req));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    if (err.status === 413) return send(413, '{"error":"body too large"}');
    console.error(err);
    send(500, '{"error":"internal error"}');
  }
});

