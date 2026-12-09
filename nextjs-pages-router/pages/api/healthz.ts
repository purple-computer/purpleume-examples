import type { NextApiRequest, NextApiResponse } from 'next';

// GET /healthz (rewritten here in next.config.mjs). Reads no setting, so it
// answers even before the secrets are set.
export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('cache-control', 'no-store');
  res.status(200).send('ok');
}
