// For your computer and for Railway: serves public/index.html and runs the
// same functions as Vercel (api/*.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import * as ban from './api/ban.js';
import * as bans from './api/bans.js';
import * as token from './api/token.js';
import * as unban from './api/unban.js';

// Path -> the module whose exported GET/POST answers it, as on Vercel.
const routes = { '/api/token': token, '/api/ban': ban, '/api/bans': bans, '/api/unban': unban };

const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Railway does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';

for (const name of ['PURPLEUME_API_SECRET', 'HOST_PASSCODE']) {
  if (!process.env[name]) console.warn(`${name} is not set: the API will answer 500 (see .env.example).`);
}
if (!process.env.UPSTASH_REDIS_REST_URL && !process.env.KV_REST_API_URL) {
  console.warn('No Redis configured: bans are kept in memory and forgotten on restart.');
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
      if (!handler) {
        const allowed = ['GET', 'POST'].filter((m) => route[m]).join(', ');
        return send(405, 'application/json', '{"error":"method not allowed"}', { allow: allowed });
      }
      const response = await handler(await toRequest(req));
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
