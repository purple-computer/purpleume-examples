// DELETE /api/clinic/session: signs the clinician out.
export default defineVisitHandler(async (event) => {
  setClinician(event, null);
  return { ok: true };
});
