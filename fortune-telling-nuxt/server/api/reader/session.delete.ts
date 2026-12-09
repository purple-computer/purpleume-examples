// DELETE /api/reader/session: signs out.
export default defineFortuneHandler((event) => {
  signOut(event);
  setResponseStatus(event, 204);
  return null;
});
