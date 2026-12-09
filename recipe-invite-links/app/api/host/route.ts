import { HOST_COOKIE, signIn } from '@/lib/host';
import { handle, json } from '@/lib/http';

// POST /api/host {"passcode"}: signs the host in. DELETE signs out.
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
    const cookie = signIn(typeof body?.passcode === 'string' ? body.passcode : '');
    if (!cookie) return json({ error: 'wrong passcode' }, 403);
    return json({ ok: true }, 200, { 'set-cookie': cookie });
  });
}

export async function DELETE() {
  return json({ ok: true }, 200, { 'set-cookie': `${HOST_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
}
