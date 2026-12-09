import { body, cleanName, handle, json, passcodeMatches } from '@/lib/http';
import { clearCookieHeader, cookieHeader } from '@/lib/session';
import { newIdentity, type Member } from '@/lib/town-hall';

// POST /api/sign-in { role, name, passcode }: leaders sign in with the host
// passcode, everyone else with the employee passcode. Both stand in for your
// company sign-in. DELETE signs out.
export async function POST(request: Request) {
  return handle(async () => {
    const input = await body(request);
    const role = input.role === 'host' ? 'host' : 'employee';
    const name = cleanName(input.name);
    if (!name) return json({ error: 'enter your name' }, 400);
    if (!passcodeMatches(role === 'host' ? 'HOST_PASSCODE' : 'EMPLOYEE_PASSCODE', input.passcode)) return json({ error: 'wrong passcode' }, 403);
    const member: Member = { role, identity: newIdentity(role), name };
    return json({ role }, 200, { 'set-cookie': cookieHeader(member) });
  });
}

export async function DELETE() {
  return new Response(null, { status: 204, headers: { 'set-cookie': clearCookieHeader } });
}
