import { joinDecision } from '../../../lib/billing';

// POST /api/readings/<id>/token?as=client|reader: a token for the reading's
// room. Only once Stripe holds the payment, and never after the reading
// ended. The page also asks again (getToken) when it has to reconnect.
export default defineFortuneHandler(async (event) => {
  const slow = await limited(event, null, 'token', 30, 60);
  if (slow) return answer(event, slow);
  const found = await readingFor(event);
  if (!found) return answer(event, { status: 404, body: { error: 'no such reading' } });
  const decision = joinDecision(found.reading);
  if (decision !== 'ok') return answer(event, { status: decision === 'ended' ? 409 : 403, body: { error: decision } });
  return { token: mint(found.reading, found.role) };
});
