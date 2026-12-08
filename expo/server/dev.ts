// The token server on your computer: `npm run dev`. The same handler as the
// Vercel Function, behind Node's HTTP server, on http://127.0.0.1:3001.
import { createServer } from 'node:http';

import { handleToken, settingsFromEnv } from './lib/token.js';

const port = Number(process.env.PORT || 3001);
const settings = settingsFromEnv();

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  let response: Response;
  if (url.pathname === '/healthz') {
    response = new Response('ok');
  } else if (url.pathname === '/api/token') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
    });
    response = await handleToken(request, settings);
  } else {
    response = Response.json({ error: 'not found' }, { status: 404 });
  }
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log(`Token server on http://127.0.0.1:${port}/api/token`));
