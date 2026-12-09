// POST /api/remove {"exam", "seat", "identity", "reason"}: the proctor ends a
// candidate's attempt and takes them out of the exam room.
//
// A page cannot remove anyone: it asks this function, which checks that the
// seat is the proctor's of this exam and then calls the REST API.
import { IDENTITY_RE, allow, clientIp, endAttempt, examOf, identityOf, isProctor, json } from './_lib.js';
import { rest } from './_rest.js';

export const REASON_MAX = 200;

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);

  const body = await request.json().catch(() => null);
  const { exam, error } = examOf(body);
  if (error) return json({ error }, 400);
  // Who asks: the seat this server gave them, never a name the page sends.
  const me = identityOf(exam, body?.seat);
  if (!me || !isProctor(me)) return json({ error: 'proctors only' }, 403);
  const target = typeof body?.identity === 'string' && IDENTITY_RE.test(body.identity) && !isProctor(body.identity) ? body.identity : null;
  if (!target) return json({ error: 'identity: a candidate of this exam' }, 400);
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!reason || [...reason].length > REASON_MAX || /[\u0000-\u001f\u007f]/.test(reason)) {
    return json({ error: `reason: 1 to ${REASON_MAX} characters` }, 400);
  }

  // First, so that the seat cannot fetch a new token while the removal runs.
  endAttempt(target);
  try {
    // ban: the identity cannot come back with the token it has; the token
    // function refuses it a new one.
    await rest().participants.remove(exam, target, { ban: true });
  } catch (err) {
    if (err?.code === 'not_found') return json({ error: 'not in the exam' }, 404);
    throw err;
  }
  // Write it on the attempt in your database; here, a log line.
  console.log(`[attempt] ${target} removed from ${exam} by ${me}: ${reason}`);
  return json({ ok: true, identity: target });
}
