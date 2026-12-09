import type { NextApiRequest, NextApiResponse } from 'next';
import { BodyTooLargeError, readRawBody } from '@purpleume/server';

import { handleWebhook } from '@/lib/webhook';

// The Pages Router parses JSON bodies by default, and the parsed object cannot
// be turned back into the exact bytes that were signed. Off for this route only.
export const config = { api: { bodyParser: false } };

// POST /api/webhooks/purpleume: events from purpleUMe.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return res.status(405).end();
  }
  const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
  if (!secret) {
    console.error('Set PURPLEUME_WEBHOOK_SECRET (see .env.example).');
    return res.status(500).end();
  }
  let raw: Buffer;
  try {
    raw = await readRawBody(req);
  } catch (err) {
    if (err instanceof BodyTooLargeError) return res.status(413).end();
    throw err;
  }
  const { status, note } = handleWebhook(raw, req.headers, secret);
  if (status === 204 && note !== 'duplicate') console.log('webhook', note);
  res.status(status).end();
}
