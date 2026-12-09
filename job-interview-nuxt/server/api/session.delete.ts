// DELETE /api/session: sign out.
export default defineInterviewHandler((event) => {
  signOut(event);
  return { ok: true };
});
