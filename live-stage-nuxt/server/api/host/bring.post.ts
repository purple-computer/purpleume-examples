// POST /api/host/bring {viewer}: brings a viewer whose hand is up on stage.
// Their page notices within 2 seconds, asks /api/token for a token that can
// publish, and joins again with it. Signed-in host only.
import { newStageIdentity } from '../../lib/store';

export default defineLiveStageHandler(async (event) => {
  requireHost(event);
  await limit(event, 'host', 'host-change', 60, 60);
  const viewer = await viewerField(event);
  const result = await useStore().bring(viewer, newStageIdentity(viewer));
  if (result.status === 'full') throw new HttpAnswer(409, 'the stage is full');
  if (result.status === 'not_raised') throw new HttpAnswer(409, 'that hand is no longer up');
});
