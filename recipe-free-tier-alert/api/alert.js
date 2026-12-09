// GET /api/alert: the open alert, or null. POST /api/alert: acknowledge it.
// Admin only: the passcode as a Bearer token.
import { allow, clientIp, ConfigError, json, same } from '../lib/http.js';
import { store } from '../lib/store.js';

function adminPasscode() {
  const p = process.env.ADMIN_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set ADMIN_PASSCODE to at least 12 characters (see .env.example)');
  return p;
}

async function adminOnly(request, run) {
  try {
    if (!allow(`alert:${clientIp(request)}`, 30, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
    const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!given || !same(given, adminPasscode())) return json({ error: 'Wrong passcode' }, 401);
    return await run(store());
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}

export function GET(request) {
  return adminOnly(request, async (s) => json({ alert: await s.getAlert() }));
}

export function POST(request) {
  return adminOnly(request, async (s) => {
    const open = await s.getAlert();
    await s.clearAlert();
    // Who acknowledged what, and when. Keep this in your database.
    if (open) console.log(JSON.stringify({ event: 'alert_acknowledged', alert: open.eventId, at: new Date().toISOString() }));
    return json({ alert: null });
  });
}
