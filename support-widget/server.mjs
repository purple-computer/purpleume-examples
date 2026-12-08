// For your computer, Render and Docker: serves the files in public/ and runs
// the same endpoints as Vercel (the files in api/). Only Node's own modules,
// apart from what the endpoints import.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const port = Number(process.env.PORT || 3000);
// Behind a proxy that sets X-Forwarded-For (Render does), its first entry is
// the client. Without one, a client could write that header itself.
const trustProxy = process.env.TRUST_PROXY === '1';

const ENDPOINTS = [
  'visitor/call', 'visitor/wait', 'visitor/end',
  'agent/session', 'agent/queue', 'agent/accept', 'agent/token', 'agent/end',
];
const api = Object.fromEntries(
  await Promise.all(ENDPOINTS.map(async (p) => [`/api/${p}`, await import(`./api/${p}.js`)])),
);

const STATIC = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/agent': ['public/agent.html', 'text/html; charset=utf-8'],
  '/agent.js': ['public/agent.js', 'text/javascript; charset=utf-8'],
  '/widget.js': ['public/widget.js', 'text/javascript; charset=utf-8'],
  // The browser SDK, a single ES module. On Vercel, `npm run build` copies it to public/rtc.js.
  '/rtc.js': ['node_modules/@purpleume/rtc/dist/index.js', 'text/javascript; charset=utf-8'],
};
// The widget and the SDK are loaded by other sites' pages.
const SHARED = new Set(['/widget.js', '/rtc.js']);

for (const name of ['PURPLEUME_API_SECRET', 'AGENT_PASSCODE']) {
  if (!process.env[name]) console.warn(`${name} is not set: see .env.example.`);
}

/** The Node request as a web Request, with the client's address in X-Forwarded-For. */
async function toRequest(req) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const forwarded = trustProxy ? (req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
  headers.set('x-forwarded-for', forwarded || (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''));
  if (!trustProxy) headers.delete('x-forwarded-proto');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 16_384) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(new URL(req.url, `http://${req.headers.host ?? 'localhost'}`), {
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

    const endpoint = api[path];
    if (endpoint) {
      const handler = endpoint[req.method];
      if (!handler) return send(405, 'application/json', '{"error":"method not allowed"}');
      const response = await handler(await toRequest(req));
      const headers = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) headers['set-cookie'] = cookies;
      res.writeHead(response.status, headers);
      return res.end(Buffer.from(await response.arrayBuffer()));
    }

    const file = STATIC[path];
    if (!file) return send(404, 'application/json', '{"error":"not found"}');
    const extra = SHARED.has(path)
      ? { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' }
      : { 'cache-control': 'no-cache' };
    send(200, file[1], await readFile(new URL(file[0], import.meta.url)), extra);
  } catch (err) {
    if (err.status === 413) return send(413, 'application/json', '{"error":"body too large"}');
    console.error(err);
    send(500, 'application/json', '{"error":"internal error"}');
  }
});

server.listen(port, () => {
  console.log(`Demo site: http://localhost:${port}   Agent console: http://localhost:${port}/agent`);
});
