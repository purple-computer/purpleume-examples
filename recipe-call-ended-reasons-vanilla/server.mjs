// For your computer and for Render: serves the files in public/ and runs the
// same functions as Vercel (api/*.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { POST as token } from './api/token.js';
import { POST as remove } from './api/remove.js';
import { POST as close } from './api/close.js';

const routes = { '/api/token': token, '/api/remove': remove, '/api/close': close };

const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Render does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';

if (!process.env.PURPLEUME_API_SECRET) {
  console.warn('PURPLEUME_API_SECRET is not set: /api/token will answer 500 (see .env.example).');
}

// The page and its modules. Nothing else in the folder is served.
const files = {
  '/': { name: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { name: 'index.html', type: 'text/html; charset=utf-8' },
  '/reasons.js': { name: 'reasons.js', type: 'text/javascript; charset=utf-8' },
};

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

const server = createServer(async (req, res) => {
  const send = (status, type, body, extra = {}) => {
    res.writeHead(status, { 'content-type': type, ...extra });
    res.end(body);
  };
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/healthz') return send(200, 'text/plain', 'ok');
    const api = routes[path];
    if (api) {
      if (req.method !== 'POST') return send(405, 'application/json', '{"error":"use POST"}', { allow: 'POST' });
      const response = await api(await toRequest(req));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const file = files[path];
    if (file) return send(200, file.type, await readFile(new URL(`public/${file.name}`, import.meta.url)));
    send(404, 'application/json', '{"error":"not found"}');
  } catch (err) {
    if (err.status === 413) return send(413, 'application/json', '{"error":"body too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Open http://localhost:${port} in two windows`));
