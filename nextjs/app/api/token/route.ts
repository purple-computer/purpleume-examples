import { AccessToken } from '@purpleume/server';

import { getUser } from '@/lib/session';

// POST /api/token: a connection token for the signed-in user. The server
// decides the room and the identity; the browser sends neither.
export async function POST() {
  const user = await getUser();
  if (!user) return Response.json({ error: 'not signed in' }, { status: 401 });

  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) {
    console.error('Set PURPLEUME_API_SECRET in .env.local (see .env.example).');
    return Response.json({ error: 'the server has no API key' }, { status: 500 });
  }

  // Signed locally, without a request to purpleUMe.
  const token = new AccessToken({ apiSecret }).mint({
    room: 'nextjs',
    identity: user.id,
    name: user.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
  return Response.json({ token }, { headers: { 'cache-control': 'no-store' } });
}
