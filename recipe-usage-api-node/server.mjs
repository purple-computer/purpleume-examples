// For your computer and for Railway: serves the page in public/ and runs the
// same function as Vercel (api/usage.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { GET as usage } from './api/usage.js';

const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Railway does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';

for (const name of ['PURPLEUME_API_SECRET', 'ADMIN_PASSCODE']) {
  if (!process.env[name]) console.warn(`${name} is not set: /api/usage will answer 500 (see .env.example).`);
}

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

const server = createServer(async (req, res) => {
  const send = (status, type, body, extra = {}) => {
    res.writeHead(status, { 'content-type': type, ...extra });
    res.end(body);
  };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') return send(200, 'text/plain', 'ok');
    if (url.pathname === '/api/usage') {
      if (req.method !== 'GET') return send(405, 'application/json', '{"error":"use GET"}', { allow: 'GET' });
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const forwarded = trustProxy ? (req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
      headers.set('x-forwarded-for', forwarded || (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''));
      const response = await usage(new Request(url, { headers }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const file = files[url.pathname];
    if (file) return send(200, file[1], await readFile(new URL(`public/${file[0]}`, import.meta.url)));
    send(404, 'application/json', '{"error":"not found"}');
  } catch (err) {
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Open http://localhost:${port}`));
