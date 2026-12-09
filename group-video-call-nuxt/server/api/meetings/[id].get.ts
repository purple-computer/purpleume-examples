import { roomOf } from '../../lib/meetings';

// GET /api/meetings/<id>: whether this server made the meeting id. The page
// answers 404 for a made-up link; the token route checks again.
export default defineMeetingHandler((event) => {
  if (!roomOf(apiSecret(), getRouterParam(event, 'id'))) throw createError({ statusCode: 404, statusMessage: 'no such meeting' });
  return { ok: true };
});
