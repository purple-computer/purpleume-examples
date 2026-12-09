// For your computer and for Railway: serves the pages in public/ and runs the
// same functions as Vercel (api/*.js). Only Node's own modules.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import * as invitation from './api/invitation.js';
import * as invites from './api/invites.js';
import * as join from './api/join.js';
import * as revoke from './api/revoke.js';
import * as webhook from './api/webhook.js';

// Path -> the module whose exported GET/POST answers it, as on Vercel.
const routes = { '/api/invites': invites, '/api/revoke': revoke, '/api/invitation': invitation, '/api/join': join, '/api/webhook': webhook };

const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Railway does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';

for (const name of ['PURPLEUME_API_SECRET', 'HOST_PASSCODE', 'SMTP_URL', 'MAIL_FROM', 'APP_URL', 'PURPLEUME_WEBHOOK_SECRET']) {
  if (!process.env[name]) console.warn(`${name} is not set: the API will answer 500 (see .env.example).`);
}

/** The Node request as a web Request, with the client's address in X-Forwarded-For. */
async function toRequest(req, maxBytes) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const forwarded = trustProxy ? (req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
  headers.set('x-forwarded-for', forwarded || (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''));
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > maxBytes) throw Object.assign(new Error('body too large'), { status: 413 });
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
      // Webhook deliveries can be larger than the small JSON of the page.
      const response = await handler(await toRequest(req, route === webhook ? 1_048_576 : 16_384));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const page = { '/': 'index.html', '/index.html': 'index.html', '/join': 'join.html', '/join.html': 'join.html' }[path];
    if (page) return send(200, 'text/html; charset=utf-8', await readFile(new URL(`public/${page}`, import.meta.url)));
    send(404, 'application/json', '{"error":"not found"}');
  } catch (err) {
    if (err.status === 413) return send(413, 'application/json', '{"error":"body too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Open http://localhost:${port}`));
