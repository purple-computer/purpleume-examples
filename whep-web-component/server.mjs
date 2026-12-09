// For your computer and for Render: serves public/ and runs the same token
// functions as Vercel (api/*.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import * as viewerToken from './api/viewer-token.js';
import * as cameraToken from './api/camera-token.js';

const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Render does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';

if (!process.env.PURPLEUME_API_SECRET) {
  console.warn('PURPLEUME_API_SECRET is not set: the token URLs will answer 500 (see .env.example).');
}

const routes = { '/api/viewer-token': viewerToken, '/api/camera-token': cameraToken };
const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/camera.html': ['camera.html', 'text/html; charset=utf-8'],
  '/whep-player.js': ['whep-player.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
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
    if (size > 4096) throw Object.assign(new Error('body too large'), { status: 413 });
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

    const route = routes[path];
    if (route) {
      const handler = route[req.method];
      if (!handler) return send(405, 'application/json', '{"error":"method not allowed"}');
      const response = await handler(await toRequest(req));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }

    const file = files[path];
    if (!file) return send(404, 'application/json', '{"error":"not found"}');
    // The player module may be loaded by pages of other sites.
    const extra = path === '/whep-player.js' ? { 'access-control-allow-origin': '*' } : {};
    send(200, file[1], await readFile(new URL(`public/${file[0]}`, import.meta.url)), extra);
  } catch (err) {
    if (err.status === 413) return send(413, 'application/json', '{"error":"body too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => {
  console.log(`Player: http://localhost:${port}`);
  console.log(`Camera: http://localhost:${port}/camera.html`);
});
