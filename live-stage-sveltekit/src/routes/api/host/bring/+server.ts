// POST /api/host/bring {viewer}: brings a viewer whose hand is up on stage.
// Their page notices within 2 seconds, asks /api/token for a token that can
// publish, and joins again with it. Signed-in host only.
import { HttpAnswer, endpoint, limit, requireHost, store, viewerField } from '#lib/server/live-stage.ts';
import { newStageIdentity } from '#lib/server/store.ts';

export const POST = endpoint(async (event) => {
  requireHost(event.cookies);
  await limit(event, 'host', 'host-change', 60, 60);
  const viewer = await viewerField(event.request);
  const result = await store().bring(viewer, newStageIdentity(viewer));
  if (result.status === 'full') throw new HttpAnswer(409, 'the stage is full');
  if (result.status === 'not_raised') throw new HttpAnswer(409, 'that hand is no longer up');
});
