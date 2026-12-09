import type { NextApiRequest, NextApiResponse } from 'next';

import { fail } from '@/lib/http';
import { checkSignIn, sessionCookie } from '@/lib/session';

// POST /api/login {"name", "passcode"}: a stand-in for your sign-in.
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return res.status(405).json({ error: 'use POST' });
  }
  try {
    const error = checkSignIn(req.body?.name, req.body?.passcode);
    if (error) return res.status(error === 'wrong passcode' ? 401 : 400).json({ error });
    res.setHeader('set-cookie', sessionCookie(req.body.name));
    res.status(204).end();
  } catch (err) {
    fail(res, err);
  }
}
