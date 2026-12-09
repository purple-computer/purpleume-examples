// DELETE /api/consultant/slots/<id>: removes a slot that nobody has booked.
export default defineConsultationHandler(async (event) => {
  requireConsultant(event);
  const result = await useStore().deleteSlot(getRouterParam(event, 'id') ?? '', Date.now());
  if (result === 'missing') throw new HttpAnswer(404, 'no such slot');
  if (result === 'booked') throw new HttpAnswer(409, 'This slot is booked.');
  setResponseStatus(event, 204);
  return null;
});
