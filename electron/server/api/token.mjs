// The Vercel Function: POST https://<your project>.vercel.app/api/token
import { handleToken, settingsFromEnv } from '../lib/token.mjs';

export function POST(request) {
  return handleToken(request, settingsFromEnv());
}
