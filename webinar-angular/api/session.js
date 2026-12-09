// GET /api/session: who this visitor is, for the route guards. The guards
// only choose a screen; the token route below is what limits each role.
import { handle, identityOf, json, sessionOf } from './_lib.js';

export async function GET(request) {
  return handle(async () => {
    const session = sessionOf(request);
    if (!session) return json({ error: 'join first' }, 401);
    return json({ role: session.role, name: session.name, identity: identityOf(session) });
  });
}
