// For your computer and for Render: serves embed.js and room.html and runs the
// same token function as Vercel (api/token.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { OPTIONS, POST } from './api/token.js';

const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Render does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';

if (!process.env.PURPLEUME_API_SECRET || (process.env.ROOM_PASSCODE ?? '').length < 12) {
  console.warn('PURPLEUME_API_SECRET or ROOM_PASSCODE is not set: /api/token will answer 500 (see .env.example).');
}

const files = {
  // Loaded by your site's pages as a module from another origin, so it needs
  // CORS itself. It holds no secret.
  '/embed.js': ['public/embed.js', 'text/javascript; charset=utf-8', { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' }],
  '/': ['public/room.html', 'text/html; charset=utf-8', {}],
  '/room.html': ['public/room.html', 'text/html; charset=utf-8', {}],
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
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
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
    if (path === '/api/token') {
      const handler = { OPTIONS, POST }[req.method];
      if (!handler) return send(405, 'application/json', '{"error":"use POST"}', { allow: 'POST, OPTIONS' });
      const response = await handler(await toRequest(req));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const file = files[path];
    if (file) return send(200, file[1], await readFile(new URL(file[0], import.meta.url)), file[2]);
    send(404, 'application/json', '{"error":"not found"}');
  } catch (err) {
    if (err.status === 413) return send(413, 'application/json', '{"error":"body too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Token function and embed.js on http://localhost:${port}`));
