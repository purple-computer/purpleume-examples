// The same handler as the Vercel Function, behind Node's HTTP server: on your
// computer (`npm run dev`, http://127.0.0.1:3001), and in the container for
// Railway (HOST=0.0.0.0). GET /healthz answers 200.
import { createServer } from 'node:http';

import { handleToken, settingsFromEnv } from './lib/token.mjs';

const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '127.0.0.1';
const settings = settingsFromEnv();
if (!settings.apiSecret) console.warn('Set PURPLEUME_API_SECRET: /api/token answers 500 until then (see .env.example).');

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  let response;
  if (url.pathname === '/healthz') {
    response = new Response('ok');
  } else if (url.pathname === '/api/token') {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4096) break;
      chunks.push(chunk);
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    response = size > 4096
      ? Response.json({ error: 'too large' }, { status: 413 })
      : await handleToken(new Request(url, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }), settings);
  } else {
    response = Response.json({ error: 'not found' }, { status: 404 });
  }
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, host, () => console.log(`Token server on http://${host}:${port}/api/token`));
