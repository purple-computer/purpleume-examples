// The Vercel Function: POST https://<your project>.vercel.app/api/token
import { handleToken, settingsFromEnv } from '../lib/token.mjs';

export function POST(request) {
  return handleToken(request, settingsFromEnv());
}

// The preflight of the app's page (CORS_ORIGINS).
export function OPTIONS(request) {
  return handleToken(request, settingsFromEnv());
}
