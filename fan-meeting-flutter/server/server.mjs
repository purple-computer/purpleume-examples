// The same routes as the Vercel Functions, behind Node's HTTP server: on your
// computer (`npm run dev`, http://127.0.0.1:3001), and in the container for
// Railway (HOST=0.0.0.0). GET /healthz answers 200.
import { createServer } from 'node:http';

import { handle } from './lib/routes.mjs';

const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '127.0.0.1';
const MAX_BODY = 8192;
if (!process.env.PURPLEUME_API_SECRET) console.warn('Set PURPLEUME_API_SECRET: the routes answer 500 until then (see .env.example).');
// One process keeps the tickets and the queue in memory unless Upstash Redis is set: run one instance.

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  let response;
  if (url.pathname === '/healthz') {
    response = new Response('ok');
  } else {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) break;
      chunks.push(chunk);
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    response = size > MAX_BODY
      ? Response.json({ error: 'too large' }, { status: 413 })
      : await handle(new Request(url, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }));
  }
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, host, () => console.log(`Meet-and-greet server on http://${host}:${port}`));
