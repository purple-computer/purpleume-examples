// POST /api/me: where the viewer is now (audience, raised or stage). The page
// asks every 2 seconds while the hand is up or the viewer is on stage, which
// also tells the server that the page is still open.
export default defineLiveStageHandler(async (event) => {
  const id = joinedViewer(event);
  await limit(event, id, 'me', 60, 60);
  const viewer = await useStore().touch(id);
  return { state: viewer.state };
});
