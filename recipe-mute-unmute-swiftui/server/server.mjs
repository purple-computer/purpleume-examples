// The token server on your computer and on Railway (or any container host):
// GET /healthz and the same functions as Vercel (api/*.js), with Node's own
// modules only.
import { createServer } from 'node:http';

import * as mute from './api/mute.js';
import * as token from './api/token.js';

// Path -> the module whose exported POST answers it, as on Vercel.
const routes = { '/api/token': token, '/api/mute': mute };
const port = Number(process.env.PORT || 3001);

for (const name of ['PURPLEUME_API_SECRET', 'CALL_PASSCODE', 'HOST_PASSCODE']) {
  if (!process.env[name]) console.warn(`${name} is not set: the API will answer 500 (see .env.example).`);
}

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
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(new URL(req.url, 'http://localhost'), { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined });
}

const server = createServer(async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body);
  };
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('ok');
    }
    const route = routes[path];
    if (!route) return send(404, '{"error":"not found"}');
    if (req.method !== 'POST') return send(405, '{"error":"use POST"}');
    const response = await route.POST(await toRequest(req));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    if (err.status === 413) return send(413, '{"error":"body too large"}');
    console.error(err);
    send(500, '{"error":"internal error"}');
  }
});

// Every interface: the iOS Simulator reaches your Mac as 127.0.0.1, a phone
// on the same Wi-Fi uses the Mac's address,
// and a container host forwards to the container's port.
server.listen(port, () => console.log(`Token server on http://localhost:${port}/api/token`));
