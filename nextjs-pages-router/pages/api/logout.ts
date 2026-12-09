import type { NextApiRequest, NextApiResponse } from 'next';

import { clearCookie } from '@/lib/session';

// POST /api/logout
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return res.status(405).json({ error: 'use POST' });
  }
  res.setHeader('set-cookie', clearCookie);
  res.status(204).end();
}
