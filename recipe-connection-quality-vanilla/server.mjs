// For your computer and for Render: serves public/ and runs the same token
// function as Vercel (api/token.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { POST as token } from './api/token.js';

const port = Number(process.env.PORT ?? 3000);
// Behind a proxy that sets X-Forwarded-For (Render does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';
// The files of public/ this server hands out, and nothing else.
const FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/quality.js', ['quality.js', 'text/javascript; charset=utf-8']],
]);

if (!process.env.PURPLEUME_API_SECRET) {
  console.warn('PURPLEUME_API_SECRET is not set: /api/token will answer 500 (see .env.example).');
}

/** The Node request as a web Request, with the client's address in X-Forwarded-For. */
async function toRequest(req) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const forwarded = trustProxy ? (req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
  headers.set('x-forwarded-for', forwarded || (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''));
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 16_384) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(new URL(req.url, 'http://localhost'), {
    method: req.method,
    headers,
    body: hasBody ? Buffer.concat(chunks) : undefined,
  });
}

export const server = createServer(async (req, res) => {
  const send = (status, type, body, extra = {}) => {
    res.writeHead(status, { 'content-type': type, ...extra });
    res.end(body);
  };
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/healthz') return send(200, 'text/plain', 'ok');
    if (path === '/api/token') {
      if (req.method !== 'POST') return send(405, 'application/json', '{"error":"use POST"}', { allow: 'POST' });
      const response = await token(await toRequest(req));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const file = FILES.get(path);
    if (file && (req.method === 'GET' || req.method === 'HEAD')) {
      return send(200, file[1], await readFile(new URL(`public/${file[0]}`, import.meta.url)));
    }
    send(404, 'application/json', '{"error":"not found"}');
  } catch (err) {
    if (err.status === 413) return send(413, 'application/json', '{"error":"body too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Open http://localhost:${server.address().port} in two windows`));
