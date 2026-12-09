// POST /api/hand {raised}: raises or lowers the viewer's hand.
export default defineLiveStageHandler(async (event) => {
  const id = joinedViewer(event);
  await limit(event, id, 'hand', 20, 60);
  const viewer = await useStore().setHand(id, (await jsonBody(event)).raised === true);
  return { state: viewer.state };
});
