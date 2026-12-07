// The token server of the example: it signs connection tokens for the app.
import { createServer } from 'node:http';

import { AccessToken, ValidationError } from '@purpleume/server';

const apiSecret = process.env.PURPLEUME_API_SECRET;
const port = Number(process.env.PORT || 3001);
if (!apiSecret) {
  console.error('Set PURPLEUME_API_SECRET in .env (see .env.example).');
  process.exit(1);
}

// Tokens are signed locally, without a request to purpleUMe.
const accessToken = new AccessToken({ apiSecret });

// /token has no sign-in, so it answers this computer only: the Android
// emulator through `adb reverse`, the iOS Simulator directly. A request that
// came through a tunnel or a proxy (ngrok, cloudflared, a reverse proxy)
// arrives from 127.0.0.1 too; these headers give it away.
const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'via'];
function fromThisComputer(req) {
  const addr = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return (addr === '::1' || addr.startsWith('127.')) && !PROXY_HEADERS.some((h) => h in req.headers);
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  try {
    if (url.pathname !== '/token') return json(404, { error: 'not found' });
    if (!fromThisComputer(req)) return json(403, { error: 'this example answers this computer only' });
    // Whoever gets a token can join. In your application, check who is
    // signed in here and take the identity from the session, not the URL.
    const token = accessToken.mint({
      // The room of the quickstart, so a browser running the quickstart with
      // a key of the same project joins the same call.
      room: 'quickstart',
      identity: url.searchParams.get('identity') ?? '',
      ttl: 600, // seconds to join; people already in the call stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json(200, { token });
  } catch (err) {
    if (err instanceof ValidationError) return json(400, { error: err.message });
    console.error(err);
    json(500, { error: 'internal error' });
  }
});

// Only this computer can reach the server: /token has no sign-in.
server.listen(port, '127.0.0.1', () => console.log(`Token server on http://127.0.0.1:${port}/token`));
