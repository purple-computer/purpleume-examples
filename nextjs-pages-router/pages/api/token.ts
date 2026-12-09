import type { NextApiRequest, NextApiResponse } from 'next';
import { AccessToken } from '@purpleume/server';

import { apiSecret, ROOM_RE } from '@/lib/config';
import { fail } from '@/lib/http';
import { getUser } from '@/lib/session';

// purpleume:excerpt start
// POST /api/token {"room": "..."}: a connection token for the signed-in user.
// The room comes from the body and is checked; the identity and the name come
// from the signed session cookie, never from the request.
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return res.status(405).json({ error: 'use POST' });
  }
  try {
    const user = getUser(req);
    if (!user) return res.status(401).json({ error: 'sign in first' });
    const room = typeof req.body?.room === 'string' ? req.body.room : '';
    // In your application, also check that this user may enter this room.
    if (!ROOM_RE.test(room)) return res.status(400).json({ error: 'room: 3 to 40 lowercase letters, digits or dashes' });

    // Signed locally, without a request to purpleUMe.
    const token = new AccessToken({ apiSecret: apiSecret() }).mint({
      room,
      identity: user.id,
      name: user.name,
      ttl: 600, // seconds to join; people already in the call stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    res.status(200).json({ token });
  } catch (err) {
    fail(res, err);
  }
}
// purpleume:excerpt end
