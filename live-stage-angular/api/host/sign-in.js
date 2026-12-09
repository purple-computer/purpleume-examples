// POST /api/host/sign-in {"passcode": "..."}: the host's sign-in. Replace it
// with your own sign-in; see the README.
import { body, clientIp, handle, json, noContent, signInHost, store } from '../_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    // Few attempts per IP address, so the passcode cannot be guessed quickly.
    const ip = clientIp(request) || 'local';
    if (!(await store().hit(`sign-in:ip:${ip}`, 10, 600))) return json({ error: 'too many attempts, wait 10 minutes' }, 429);

    const header = signInHost((await body(request)).passcode);
    if (!header) return json({ error: 'wrong passcode' }, 401);
    return noContent({ 'set-cookie': header });
  });
}
