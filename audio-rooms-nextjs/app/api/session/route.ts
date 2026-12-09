import { handle, json } from '@/lib/http';
import { cookieHeader, HOST_COOKIE, hostValue, passcodeOk } from '@/lib/session';

// POST /api/session {"passcode"}: sign in as the host.
export async function POST(request: Request) {
  return handle(async () => {
    const body = await request.json().catch(() => null);
    if (!passcodeOk(body?.passcode)) return json({ error: 'wrong passcode' }, 403);
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader(HOST_COOKIE, hostValue()) });
  });
}
