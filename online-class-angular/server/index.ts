// One Node server for your computer and for Render:
//   GET  /healthz       200 "ok", for the platform's health check
//   /api/teacher, /api/join, /api/token, /api/me, /api/speak, /api/end, /api/leave
//                       the same functions Vercel runs (api/)
//   anything else       the built app in dist/app/browser (ng build)
//
// In development `ng serve` serves the app on port 4200 and proxies /api here
// (proxy.conf.json).
//
// Node runs this TypeScript file as it is (type stripping, Node 22.18 and later),
// and the server needs no build step.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as end from '../api/end.js';
import * as joinClass from '../api/join.js';
import * as leave from '../api/leave.js';
import * as me from '../api/me.js';
import * as speak from '../api/speak.js';
import * as teacher from '../api/teacher.js';
import * as token from '../api/token.js';

type Handler = (request: Request) => Promise<Response>;
// The functions of api/, by path, as Vercel routes them: each exports a
// function per HTTP method.
const routes: Record<string, Partial<Record<'GET' | 'POST', Handler>>> = {
  '/api/teacher': teacher,
  '/api/join': joinClass,
  '/api/token': token,
  '/api/me': me,
  '/api/speak': speak,
  '/api/end': end,
  '/api/leave': leave,
};

const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Render does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';
const dist = fileURLToPath(new URL('../dist/app/browser/', import.meta.url));

if (!process.env.PURPLEUME_API_SECRET) {
  console.warn('PURPLEUME_API_SECRET is not set: /api/teacher will answer 500 (see .env.example).');
}

/** The Node request as a web Request, with the client's address in X-Forwarded-For, as on Vercel. */
async function toRequest(req: IncomingMessage): Promise<Request> {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const forwarded = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim() : '';
  headers.set('x-forwarded-for', forwarded || (req.socket.remoteAddress ?? ''));
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > 16_384) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  return new Request(new URL(req.url ?? '/', 'http://localhost'), {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
  });
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.json': 'application/json',
};

/** A file from dist/, or index.html for any other path. */
async function sendStatic(path: string, res: ServerResponse): Promise<void> {
  const file = normalize(join(dist, decodeURIComponent(path)));
  const inside = file.startsWith(dist) || file + sep === dist;
  for (const candidate of inside && extname(file) ? [file, join(dist, 'index.html')] : [join(dist, 'index.html')]) {
    try {
      const body = await readFile(candidate);
      const hashed = candidate.includes(`${sep}assets${sep}`);
      res.writeHead(200, {
        'content-type': TYPES[extname(candidate)] ?? 'application/octet-stream',
        'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(body);
      return;
    } catch {
      // try the next candidate
    }
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Run npm run build first, or open the app on ng serve (npm run dev)');
}

const server = createServer(async (req, res) => {
  const send = (status: number, type: string, body: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': type, ...extra });
    res.end(body);
  };
  try {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path === '/healthz') return send(200, 'text/plain', 'ok');
    const route = routes[path];
    if (route) {
      const fn = route[req.method as 'GET' | 'POST'];
      const allow = Object.keys(route).join(', ');
      if (!fn) return send(405, 'application/json', `{"error":"use ${allow}"}`, { allow });
      const response = await fn(await toRequest(req));
      // getSetCookie keeps each Set-Cookie header whole.
      const headers: Record<string, string | string[]> = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) headers['set-cookie'] = cookies;
      res.writeHead(response.status, headers);
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    if (path.startsWith('/api/')) return send(404, 'application/json', '{"error":"not found"}');
    await sendStatic(path, res);
  } catch (err) {
    if ((err as { status?: number }).status === 413) return send(413, 'application/json', '{"error":"body too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Open http://localhost:${port}`));
