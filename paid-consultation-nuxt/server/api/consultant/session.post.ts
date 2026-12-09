// POST /api/consultant/session {"passcode": "..."}: signs in.
export default defineConsultationHandler(async (event) => {
  // Few tries per IP address, so the passcode cannot be guessed by trying.
  await limit(event, null, 'sign-in', 10, 600);
  const body = ((await readBody(event).catch(() => null)) ?? {}) as Record<string, unknown>;
  if (typeof body.passcode !== 'string' || !signIn(event, body.passcode)) throw new HttpAnswer(401, 'wrong passcode');
  return { signedIn: true };
});
