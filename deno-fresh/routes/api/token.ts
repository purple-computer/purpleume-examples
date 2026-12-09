// POST /api/token: a connection token for the room and identity of the session.
import { configError, readConfig } from '../../lib/config.ts';
import { tokenFor } from '../../lib/token.ts';
import { define } from '../../utils.ts';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export const handler = define.handlers({
  POST(ctx) {
    const config = readConfig();
    const problem = configError(config);
    if (problem) return json({ error: problem }, 500);
    // A form on another site cannot send application/json, and the cookie is SameSite=Strict.
    if (!(ctx.req.headers.get('content-type') ?? '').startsWith('application/json')) {
      return json({ error: 'Send Content-Type: application/json' }, 415);
    }
    const session = ctx.state.session;
    if (!session) return json({ error: 'Sign in first' }, 401);
    return json({ token: tokenFor(config.apiSecret, session), room: session.room, identity: session.identity });
  },
});
