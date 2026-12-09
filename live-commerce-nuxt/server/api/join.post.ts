import { join } from '../lib/show';

// POST /api/join {"name", "passcode"?}: signs the visitor in for the show.
// With the host passcode they open the studio; without one they watch.
export default defineShopHandler(async (event) => {
  const body = await readBody<{ name?: unknown; passcode?: unknown }>(event).catch(() => null);
  const { session, ...result } = await join(useStore(), hostPasscode(), clientIp(event), body);
  if (session) setSession(event, session);
  return answer(event, result);
});
