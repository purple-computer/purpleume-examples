// DELETE /api/consultant/session: signs out.
export default defineConsultationHandler(async (event) => {
  signOut(event);
  setResponseStatus(event, 204);
  return null;
});
