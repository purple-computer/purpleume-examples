import { handle, isReader, json, limited, signIn, signOut } from '@/lib/server';

// The reader's mock sign-in: one passcode, CONSULTANT_PASSCODE. Replace it
// with your real sign-in (see the README).

// GET /api/reader/session: whether the reader is signed in.
export async function GET() {
  return handle(async () => json({ signedIn: await isReader() }));
}

// POST /api/reader/session {"passcode": "..."}: signs in.
export async function POST(request: Request) {
  return handle(async () => {
    // Few tries per IP address, so the passcode cannot be guessed by trying.
    const slow = await limited(request, null, 'sign-in', 10, 600);
    if (slow) return slow;
    const body = await request.json().catch(() => ({}));
    const ok = typeof body.passcode === 'string' && (await signIn(body.passcode));
    return ok ? json({ signedIn: true }) : json({ error: 'wrong passcode' }, 401);
  });
}

// DELETE /api/reader/session: signs out.
export async function DELETE() {
  return handle(async () => {
    await signOut();
    return new Response(null, { status: 204 });
  });
}
