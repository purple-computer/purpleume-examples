// For your computer and for Railway: serves public/index.html and runs the
// same functions as Vercel (api/login.js, api/token.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { POST as login } from './api/login.js';
import { POST as token } from './api/token.js';
import { settings } from './lib/auth.js';

const port = Number(process.env.PORT || 3000);
const routes = { '/api/login': login, '/api/token': token };

const problem = settings().error;
if (problem) console.warn(`${problem}: /api/login and /api/token answer 500 until then (see .env.example).`);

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
      if (req.method !== 'POST') return send(405, 'application/json', '{"error":"use POST"}', { allow: 'POST' });
      const response = await route(await toRequest(req));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    if (path === '/' || path === '/index.html') {
      return send(200, 'text/html; charset=utf-8', await readFile(new URL('public/index.html', import.meta.url)));
    }
    send(404, 'application/json', '{"error":"not found"}');
  } catch (err) {
    if (err.status === 413) return send(413, 'application/json', '{"error":"body too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Open http://localhost:${port}`));
