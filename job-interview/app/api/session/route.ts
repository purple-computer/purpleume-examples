import { handle, json } from '@/lib/http';
import { cleanText } from '@/lib/interviews';
import { clearCookieHeader, cookieHeader, passcodeOk, sessionValue } from '@/lib/session';

// POST /api/session {"name", "passcode"}: sign in as an interviewer.
export async function POST(request: Request) {
  return handle(async () => {
    const body = await request.json().catch(() => null);
    const name = cleanText(body?.name, 60);
    if (!name) return json({ error: 'name: 1 to 60 characters' }, 400);
    if (!passcodeOk(body?.passcode)) return json({ error: 'wrong passcode' }, 403);
    return json({ name }, 200, { 'set-cookie': cookieHeader(sessionValue(name)) });
  });
}

// DELETE /api/session: sign out.
export function DELETE() {
  return json({ ok: true }, 200, { 'set-cookie': clearCookieHeader });
}
