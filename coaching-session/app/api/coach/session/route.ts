import { handle, isCoach, json, limited, signIn, signOut } from '@/lib/server';

// The coach's mock sign-in: one passcode, COACH_PASSCODE. Replace it
// with your real sign-in (see the README).

// GET /api/coach/session: whether the coach is signed in.
export async function GET() {
  return handle(async () => json({ signedIn: await isCoach() }));
}

// POST /api/coach/session {"passcode": "..."}: signs in.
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

// DELETE /api/coach/session: signs out.
export async function DELETE() {
  return handle(async () => {
    await signOut();
    return new Response(null, { status: 204 });
  });
}
