// POST /api/staff-token {"room"}: a token to look into a room from
// watch.html. It can subscribe but not publish, so the others see a staff
// member in the list but no camera or microphone. Console only.
import { randomUUID } from 'node:crypto';

import { adminOnly, roomOf } from '../lib/admin.js';
import { json } from '../lib/http.js';
import { accessToken } from '../lib/purpleume.js';

export async function POST(request) {
  return adminOnly(request, async (body) => {
    const room = roomOf(body);
    const token = accessToken().mint({
      room,
      identity: `staff-${randomUUID()}`,
      name: 'Staff',
      ttl: 600,
      grants: { publish: false, subscribe: true, sources: [], message: false },
    });
    return json({ token });
  });
}
