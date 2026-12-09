import { body, clientIp, handle, json, signInHost, store } from '@/lib/server';

// POST /api/host/sign-in {passcode}: the performer's sign-in. Replace it with
// your own sign-in; see the README.
export async function POST(request: Request) {
  return handle(async () => {
    // Few attempts per IP address, so the passcode cannot be guessed quickly.
    const ip = clientIp(request) || 'local';
    if (!(await store().hit(`sign-in:ip:${ip}`, 10, 600))) return json({ error: 'too many attempts, wait 10 minutes' }, 429);

    if (!(await signInHost((await body(request)).passcode))) return json({ error: 'wrong passcode' }, 401);
    return new Response(null, { status: 204 });
  });
}
