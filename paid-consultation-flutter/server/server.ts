// The server outside Vercel: on your computer (`npm run dev`), in Docker and
// on Railway (`npm start`). The same routes as the Vercel Function, behind
// Node's HTTP server.
import { createServer } from 'node:http';

import { app, closeEndedRoomsSoon } from './lib/app.js';

const port = Number(process.env.PORT || 3001);
// 127.0.0.1 on your computer: the Android emulator reaches it as 10.0.2.2.
// The Dockerfile sets HOST=0.0.0.0.
const host = process.env.HOST || '127.0.0.1';

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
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
}).listen(port, host, () => console.log(`Consultation server on http://${host}:${port}`));

// A server that keeps running closes the rooms of ended consultations by
// itself, also while nobody has the app open.
setInterval(() => void closeEndedRoomsSoon(), 60_000).unref();
