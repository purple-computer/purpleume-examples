import { body, handle, json } from '@/lib/http';
import { signIn } from '@/lib/staff';

// POST /api/staff {"passcode"}: the sign-in of the guest and the moderator.
export async function POST(request: Request) {
  return handle(async () => {
    const cookie = signIn((await body(request)).passcode);
    if (!cookie) return json({ error: 'wrong passcode' }, 403);
    return json({ ok: true }, 200, { 'set-cookie': cookie });
  });
}
