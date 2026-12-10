// The server outside Vercel: on your computer (`npm run dev`), in Docker and
// on Railway (`npm start`). The same routes as the Vercel Function, behind
// Node's HTTP server, and the expert's console at /.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

import { app } from './lib/app.js';

const port = Number(process.env.PORT || 3001);
// 127.0.0.1 on your computer: the Android emulator reaches it through
// `adb reverse`. The Dockerfile sets HOST=0.0.0.0.
const host = process.env.HOST || '127.0.0.1';
// public/ sits next to server.ts, and one folder up from dist/server.js.
const page = new URL(import.meta.url.includes('/dist/') ? '../public/index.html' : './public/index.html', import.meta.url);

createServer(async (req, res) => {
  try {
    // Railway and other hosts end TLS in front of the server and say so in
    // X-Forwarded-Proto. The scheme only shapes the tour link the agent gets.
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0] === 'https' ? 'https' : 'http';
    const url = new URL(req.url ?? '/', `${proto}://${req.headers.host ?? 'localhost'}`);
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(await readFile(page));
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > 16_384) {
        res.writeHead(413, { 'content-type': 'application/json' });
        return res.end('{"error":"body too large"}');
      }
      chunks.push(chunk as Buffer);
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const response = await app(new Request(url, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    console.error(err);
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'internal error' }));
  }
}).listen(port, host, () => console.log(`Remote assist server on http://${host}:${port}`));
