// The agents' mock sign-in: one passcode, AGENT_PASSCODE. Replace it with your
// real sign-in (see the README).
import { agentOf, body, clean, clearedCookie, clientIp, handle, isSecure, json, limited, sessionCookie } from '../../lib/server.js';

// GET /api/agent/session: who is signed in.
export function GET(request) {
  return handle(async () => {
    const agent = agentOf(request);
    return json(agent ? { signedIn: true, name: agent.name } : { signedIn: false });
  });
}

// POST /api/agent/session {"passcode", "name"}: signs in.
export function POST(request) {
  return handle(async () => {
    // Few tries per address, so the passcode cannot be guessed by trying.
    const slow = await limited(`sign-in:${clientIp(request) || 'unknown'}`, 10, 600);
    if (slow) return slow;
    const input = await body(request);
    const name = clean(input.name, 40) || 'Support';
    const cookie = typeof input.passcode === 'string' ? sessionCookie(input.passcode, name, isSecure(request)) : null;
    if (!cookie) return json({ error: 'wrong passcode' }, 401);
    return json({ signedIn: true, name }, 200, { 'set-cookie': cookie });
  });
}

// DELETE /api/agent/session: signs out.
export function DELETE() {
  return new Response(null, { status: 204, headers: { 'set-cookie': clearedCookie() } });
}
