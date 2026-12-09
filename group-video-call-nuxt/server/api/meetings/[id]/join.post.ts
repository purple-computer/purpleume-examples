import { randomUUID } from 'node:crypto';

import { roomOf } from '../../../lib/meetings';
import { cleanName } from '../../../lib/text';

// POST /api/meetings/<id>/join {"name"}: anyone with the link enters a name.
// The server makes the identity and keeps it, with the meeting, in a signed
// cookie: the same person after a reload, and nobody can pick someone else's.
export default defineMeetingHandler(async (event) => {
  const meeting = getRouterParam(event, 'id') ?? '';
  if (!roomOf(apiSecret(), meeting)) {
    setResponseStatus(event, 404);
    return { error: 'no such meeting' };
  }
  const name = cleanName((await readBody<{ name?: unknown }>(event).catch(() => null))?.name);
  if (!name) {
    setResponseStatus(event, 400);
    return { error: 'enter your name' };
  }
  setAttendee(event, { meeting, identity: `u-${randomUUID()}`, name });
  setResponseStatus(event, 204);
  return null;
});
