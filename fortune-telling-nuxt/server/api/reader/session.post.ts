// POST /api/reader/session {"passcode": "..."}: signs in.
export default defineFortuneHandler(async (event) => {
  // Few tries per IP address, so the passcode cannot be guessed by trying.
  const slow = await limited(event, null, 'sign-in', 10, 600);
  if (slow) return answer(event, slow);
  const body = await readBody<{ passcode?: unknown }>(event).catch(() => null);
  const ok = typeof body?.passcode === 'string' && signIn(event, body.passcode);
  return ok ? { signedIn: true } : answer(event, { status: 401, body: { error: 'wrong passcode' } });
});
