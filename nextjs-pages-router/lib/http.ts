import type { NextApiResponse } from 'next';

import { ConfigError } from './config';

/** Answers a ConfigError with its message (what to set), anything else with 500. */
export function fail(res: NextApiResponse, err: unknown): void {
  if (err instanceof ConfigError) {
    console.error(err.message);
    return res.status(500).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: 'internal error' });
}
