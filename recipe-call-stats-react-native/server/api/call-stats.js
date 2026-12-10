// The Vercel Function: POST https://<your project>.vercel.app/api/call-stats
// server.mjs calls the same handler on your computer and on Railway.
import { handleCallStats } from '../lib/callStats.js';

export function POST(request) {
  return handleCallStats(request);
}
