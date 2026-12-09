import { handle, json } from '@/lib/http';
import { cleanName, clearCookieHeader, cookieHeader, memberValue, moderatorPasscodeOk } from '@/lib/session';

// POST /api/session {"name", "passcode"?}: sign in as a member, or as a
// moderator with the moderator passcode. DELETE: sign out.
export async function POST(request: Request) {
  return handle(async () => {
    const body = await request.json().catch(() => null);
    const name = cleanName(body?.name);
    if (!name) return json({ error: 'enter a name' }, 400);
    let role: 'member' | 'moderator' = 'member';
    if (body?.passcode) {
      if (!moderatorPasscodeOk(body.passcode)) return json({ error: 'wrong moderator passcode' }, 403);
      role = 'moderator';
    }
    return json({ ok: true, role }, 200, { 'set-cookie': cookieHeader(memberValue(name, role)) });
  });
}

export function DELETE() {
  return json({ ok: true }, 200, { 'set-cookie': clearCookieHeader });
}
