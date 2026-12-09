// For your computer and for Render: the page and the same functions as on
// Vercel (the files in api/). `npm run dev` adds the Vite dev server; `npm start`
// serves the built page from dist/.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { POST as lobby } from './api/lobby.js';
import { POST as report } from './api/report.js';
import { POST as start } from './api/start.js';
import { POST as teamToken } from './api/team-token.js';
import { POST as token } from './api/token.js';

const routes = { '/api/lobby': lobby, '/api/token': token, '/api/start': start, '/api/team-token': teamToken, '/api/report': report };
const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Render does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';
const dist = fileURLToPath(new URL('dist/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

if (!process.env.PURPLEUME_API_SECRET) {
  console.warn('PURPLEUME_API_SECRET is not set: the functions in api/ will answer 500 (see .env.example).');
}

// In development, Vite serves the page and compiles the TypeScript.
const vite = dev
  ? await (await import('vite')).createServer({ server: { middlewareMode: true }, appType: 'spa' })
  : null;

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
  return new Request(new URL(req.url, 'http://localhost'), { method: req.method, headers, body: Buffer.concat(chunks) });
}

async function serveFile(path, res) {
  const file = normalize(join(dist, path === '/' ? 'index.html' : decodeURIComponent(path)));
  if (!file.startsWith(dist.endsWith(sep) ? dist : dist + sep)) return false;
  try {
    const body = await readFile(file);
    const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': cache });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}

const server = createServer(async (req, res) => {
  const send = (status, body, extra = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...extra });
    res.end(body);
  };
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/healthz') return send(200, 'ok', { 'content-type': 'text/plain' });
    const route = routes[path];
    if (route) {
      if (req.method !== 'POST') return send(405, '{"error":"use POST"}', { allow: 'POST' });
      const response = await route(await toRequest(req));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    if (path.startsWith('/api/')) return send(404, '{"error":"not found"}');
    if (vite) return vite.middlewares(req, res);
    if (await serveFile(path, res)) return;
    if (!(await serveFile('/', res))) send(404, '{"error":"run npm run build first"}');
  } catch (err) {
    if (err.status === 413) return send(413, '{"error":"body too large"}');
    console.error(err);
    send(500, '{"error":"internal error"}');
  }
});

server.listen(port, () => console.log(`Open http://localhost:${port}, create a lobby and open its link in a second window`));
