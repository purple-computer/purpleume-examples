// The Vercel Function for POST /api/meetings/[id]/token. Every route runs the same handler,
// which looks at the path (lib/api.mjs).
import { handle, settingsFromEnv } from '../../../lib/api.mjs';

export function POST(request) {
  return handle(request, settingsFromEnv());
}
