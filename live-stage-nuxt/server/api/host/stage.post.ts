// POST /api/host/stage: raised hands and the guests on stage. The host's page
// asks every 2 seconds. Signed-in host only.
import type { Viewer } from '../../lib/store';

export default defineLiveStageHandler(async (event) => {
  requireHost(event);
  await limit(event, 'host', 'host-stage', 120, 60);
  const { hands, stage } = await useStore().list();
  // Only what the host's page shows.
  const show = ({ id, name, stageIdentity }: Viewer) => ({ id, name, identity: stageIdentity || undefined });
  return { hands: hands.map(show), stage: stage.map(show) };
});
