// Serves the viewer page and signs tokens that can watch but not publish.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { ValidationError } from '@purpleume/server';
import { accessToken, ROOM } from './config.mjs';

const port = Number(process.env.PORT || 3000);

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
      // The prefix keeps a viewer from joining as "studio", which would
      // disconnect the broadcaster. In your application, check here who may
      // watch, and take the identity from the session.
      const token = accessToken.mint({
        room: ROOM,
        identity: `viewer-${url.searchParams.get('viewer') ?? ''}`,
        ttl: 600, // seconds to join; people already watching stay connected
        grants: { publish: false, subscribe: true, message: false },
      });
      return json(200, { token });
    }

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

// Only this computer can reach the server: /token has no sign-in.
server.listen(port, '127.0.0.1', () => console.log(`Viewer page: http://localhost:${port}`));
