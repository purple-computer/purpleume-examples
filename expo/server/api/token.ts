// The Vercel Function: POST https://<your project>.vercel.app/api/token
import { handleToken, settingsFromEnv } from '../lib/token.js';

export function POST(request: Request): Promise<Response> {
  return handleToken(request, settingsFromEnv());
}
