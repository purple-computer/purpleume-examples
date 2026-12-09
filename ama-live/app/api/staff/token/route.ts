import { amaRoom, GUEST_IDENTITY } from '@/lib/ama';
import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';
import { isStaff } from '@/lib/staff';

// POST /api/staff/token: the guest's camera and microphone.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isStaff(request)) return json({ error: 'sign in first' }, 401);
    const token = accessToken().mint({
      room: amaRoom(),
      identity: GUEST_IDENTITY,
      name: 'Guest',
      ttl: 300,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token });
  });
}
