// The server outside Vercel: on your computer (`npm run dev`), in Docker and
// on Railway (`npm start`). The same routes as the Vercel Function, behind
// Node's HTTP server.
import { createServer } from 'node:http';

import { app } from './lib/app.js';

const port = Number(process.env.PORT || 3001);
// 127.0.0.1 on your computer: the Android emulator reaches it through
// `adb reverse`. The Dockerfile sets HOST=0.0.0.0.
const host = process.env.HOST || '127.0.0.1';

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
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
}).listen(port, host, () => console.log(`Live tour server on http://${host}:${port}`));
