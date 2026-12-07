// Serves the viewer page and the camera page, and signs their tokens.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

const apiSecret = process.env.PURPLEUME_API_SECRET;
if (!apiSecret) {
  console.error('Set PURPLEUME_API_SECRET in .env (see .env.example).');
  process.exit(1);
}
const port = Number(process.env.PORT || 3000);

// Tokens are signed locally, without a request to purpleUMe.
const accessToken = new AccessToken({ apiSecret });
const ROOM = 'whep-demo';
// The token's region is "global" unless you set one; the WHEP endpoint must be
// the one of the token's region.
const WHEP_URL = 'https://global.rtc.purpleume.com/whep';

// The tokens have no sign-in, so they are given to this computer only. A
// request that came through a tunnel or a proxy (ngrok, cloudflared, a reverse
// proxy) arrives from 127.0.0.1 too; these headers give it away.
const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'via'];
function fromThisComputer(req) {
  const addr = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return (addr === '::1' || addr.startsWith('127.')) && !PROXY_HEADERS.some((h) => h in req.headers);
}

const tokens = {
  // A viewer can watch and nothing else. WHEP allows one session per
  // identity, so every viewer gets its own.
  '/viewer-token': () => ({
    token: accessToken.mint({
      room: ROOM,
      identity: `viewer-${randomBytes(6).toString('hex')}`,
      ttl: 600, // seconds to start watching; a session that runs is not cut off
      grants: { publish: false, subscribe: true, sources: [], message: false },
    }),
    whepUrl: WHEP_URL,
  }),
  // The camera page publishes a camera and a microphone and watches nothing.
  '/camera-token': () => ({
    token: accessToken.mint({
      room: ROOM,
      identity: 'camera', // one camera at a time: a second one replaces the first
      ttl: 600,
      grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
    }),
  }),
};

const files = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/viewer.js': ['public/viewer.js', 'text/javascript; charset=utf-8'],
  '/camera': ['public/camera.html', 'text/html; charset=utf-8'],
  '/camera.js': ['public/camera.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  // Only the camera page uses the browser SDK. The viewer does not.
  '/rtc.js': ['node_modules/@purpleume/rtc/dist/index.js', 'text/javascript; charset=utf-8'],
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  try {
    const mint = tokens[url.pathname];
    if (mint) {
      if (!fromThisComputer(req)) return json(403, { error: 'this example answers this computer only' });
      return json(200, mint());
    }

    const file = files[url.pathname];
    if (!file) return json(404, { error: 'not found' });
    const body = await readFile(new URL(file[0], import.meta.url));
    res.writeHead(200, { 'content-type': file[1] });
    res.end(body);
  } catch (err) {
    console.error(err);
    json(500, { error: 'internal error' });
  }
});

// Only this computer can reach the server: the token endpoints have no sign-in.
server.listen(port, '127.0.0.1', () => {
  console.log(`Viewer: http://localhost:${port}`);
  console.log(`Camera: http://localhost:${port}/camera`);
});
