// The Vercel Function: POST https://<your project>.vercel.app/api/token
// server.mjs calls the same handler on your computer and on Railway.
import { handleToken } from '../lib/token.js';

export function POST(request) {
  return handleToken(request);
}
