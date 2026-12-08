import { handle, isAdmin, json, limited, signIn, signOut } from '@/lib/server';

// The console's mock sign-in: one passcode, ADMIN_PASSCODE. Replace it with
// your real sign-in and a moderator role (see the README).

// GET /api/session: whether the admin is signed in.
export async function GET() {
  return handle(async () => json({ signedIn: await isAdmin() }));
}

// POST /api/session {"passcode": "..."}: signs in.
export async function POST(request: Request) {
  return handle(async () => {
    // Few tries per IP address, so the passcode cannot be guessed by trying.
    const slow = await limited(request, 'sign-in', 10, 600);
    if (slow) return slow;
    const body = await request.json().catch(() => ({}));
    const ok = typeof body.passcode === 'string' && (await signIn(body.passcode));
    return ok ? json({ signedIn: true }) : json({ error: 'wrong passcode' }, 401);
  });
}

// DELETE /api/session: signs out.
export async function DELETE() {
  return handle(async () => {
    await signOut();
    return new Response(null, { status: 204 });
  });
}
