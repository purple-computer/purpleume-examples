// POST /api/host/send-back {viewer}: sends a guest back to the audience. The
// server removes their stage identity from the room; their page then joins
// again with a view-only token. Signed-in host only.
import { sendToAudience } from '../../lib/stage';

export default defineLiveStageHandler(async (event) => {
  requireHost(event);
  await limit(event, 'host', 'host-change', 60, 60);
  await sendToAudience(useStore(), usePurpleume(), await viewerField(event), roomName());
});
