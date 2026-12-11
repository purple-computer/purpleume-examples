// The whole backend: it serves the page and signs connection tokens.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { AccessToken, ValidationError } from '@purpleume/server';

const apiSecret = process.env.PURPLEUME_API_SECRET;
const port = Number(process.env.PORT || 3000);
if (!apiSecret) {
  console.error('Set PURPLEUME_API_SECRET in .env (see .env.example).');
  process.exit(1);
}

// Tokens are signed locally, without a request to purpleUMe.
const accessToken = new AccessToken({ apiSecret });

// /token has no sign-in, so it answers this computer only. A request that came
// through a tunnel or a proxy (ngrok, cloudflared, a reverse proxy) arrives
// from 127.0.0.1 too; these headers give it away.
const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'via'];
function fromThisComputer(req) {
  const addr = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return (addr === '::1' || addr.startsWith('127.')) && !PROXY_HEADERS.some((h) => h in req.headers);
}

const files = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['public/favicon.svg', 'image/svg+xml'],
  // The browser SDK is a single ES module, so no bundler is needed.
  '/rtc.js': ['node_modules/@purpleume/rtc/dist/index.js', 'text/javascript; charset=utf-8'],
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  try {
    if (url.pathname === '/token') {
      if (!fromThisComputer(req)) return json(403, { error: 'this example answers this computer only' });
      // Whoever gets a token can join. In your application, check who is
      // signed in here and take the identity from the session, not the URL.
      const token = accessToken.mint({
        room: 'quickstart',
        identity: url.searchParams.get('identity') ?? '',
        ttl: 600, // seconds to join; people already in the call stay connected
        // Written out: a token without grants allows everything.
        grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
      });
      return json(200, { token });
    }

    // Browsers ask for /favicon.ico on their own; the page names the SVG.
    if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    const file = files[url.pathname];
    if (!file) return json(404, { error: 'not found' });
    const body = await readFile(new URL(file[0], import.meta.url));
    res.writeHead(200, { 'content-type': file[1] });
    res.end(body);
  } catch (err) {
    if (err instanceof ValidationError) return json(400, { error: err.message });
    console.error(err);
    json(500, { error: 'internal error' });
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use (EADDRINUSE). Set another one in .env, for example PORT=3001, and open http://localhost:3001.`);
    process.exit(1);
  }
  throw err;
});

// Only this computer can reach the server: /token has no sign-in.
server.listen(port, '127.0.0.1', () => console.log(`Open http://localhost:${port} in two tabs`));
