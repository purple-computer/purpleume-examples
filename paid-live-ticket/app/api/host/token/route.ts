import { handle, hostToken, isHost, json, limited, showEvent } from '@/lib/server';

// POST /api/host/token: the performer's token for the browser, to go live
// with the camera. Signed-in performer only.
export async function POST(request: Request) {
  return handle(async () => {
    if (!(await isHost())) return json({ error: 'sign in as the performer' }, 401);
    const slow = await limited(request, 'host', 'host-token', 30, 60);
    if (slow) return slow;
    return json({ token: hostToken(showEvent()) });
  });
}
