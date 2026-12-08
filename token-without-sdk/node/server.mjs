// The smallest token server: POST /token and GET /healthz, on node:http.
import { createServer } from 'node:http';
import { issue } from './issue.mjs';

const env = { secret: process.env.PURPLEUME_API_SECRET, passcode: process.env.ROOM_PASSCODE };
const port = Number(process.env.PORT || 8080);

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'GET' && path === '/healthz') return send(res, 200, { ok: true });
  if (path !== '/token') return send(res, 404, { error: 'Not found' });
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 4096) req.destroy();
  });
  req.on('end', () => {
    const out = issue(body, env);
    send(res, out.status, out.body);
  });
}).listen(port, () => console.log(`Listening on http://localhost:${port}`));
