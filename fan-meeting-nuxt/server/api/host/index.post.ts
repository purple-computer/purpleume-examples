// POST /api/host {"passcode"}: the sign-in of the talent and the staff.
export default defineFanMeetingHandler(async (event) => {
  const body = ((await readBody(event).catch(() => null)) ?? {}) as Record<string, unknown>;
  if (!signInHost(event, body.passcode)) throw new HttpAnswer(403, 'wrong passcode');
  return { ok: true };
});
