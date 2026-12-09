// For your computer and for Railway: serves public/ and runs the same
// function as Vercel (api/token.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { POST as token } from './api/token.js';

const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Railway does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';

if (!process.env.PURPLEUME_API_SECRET) console.warn('PURPLEUME_API_SECRET is not set: /api/token will answer 500 (see .env.example).');
if (!process.env.HOST_PASSCODE) console.warn('HOST_PASSCODE is not set: nobody can join as host (see .env.example).');

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/people.js': ['people.js', 'text/javascript; charset=utf-8'],
};

const server = createServer(async (req, res) => {
  const send = (status, type, body, extra = {}) => {
    res.writeHead(status, { 'content-type': type, ...extra });
    res.end(body);
  };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') return send(200, 'text/plain', 'ok');
    if (url.pathname === '/api/token') {
      if (req.method !== 'POST') return send(405, 'application/json', '{"error":"use POST"}', { allow: 'POST' });
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 16_384) return send(413, 'application/json', '{"error":"body too large"}');
        chunks.push(c);
      }
      const forwarded = trustProxy ? (req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
      const response = await token(new Request(url, {
        method: 'POST',
        headers: {
          'content-type': req.headers['content-type'] ?? 'application/json',
          'x-forwarded-for': forwarded || (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''),
        },
        body: Buffer.concat(chunks),
      }));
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
