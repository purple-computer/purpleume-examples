// POST /api/host/sign-out
export default defineLiveStageHandler(async (event) => {
  signOutHost(event);
});
