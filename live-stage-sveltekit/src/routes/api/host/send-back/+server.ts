// POST /api/host/send-back {viewer}: sends a guest back to the audience. The
// server removes their stage identity from the room; their page then joins
// again with a view-only token. Signed-in host only.
import { endpoint, limit, purpleume, requireHost, roomName, store, viewerField } from '#lib/server/live-stage.ts';
import { sendToAudience } from '#lib/server/stage.ts';

export const POST = endpoint(async (event) => {
  requireHost(event.cookies);
  await limit(event, 'host', 'host-change', 60, 60);
  await sendToAudience(store(), purpleume(), await viewerField(event.request), roomName());
});
