// POST /session (the sign-in form): checks the passcode, sets the cookie, opens the room.
import { setCookie } from '@std/http/cookie';

import { configError, readConfig } from '../lib/config.ts';
import { COOKIE, ROOM_RE, samePasscode, sealSession, SESSION_SECONDS } from '../lib/session.ts';
import { define } from '../utils.ts';

const back = (room: string, error: string) =>
  new Response(null, { status: 303, headers: { location: `/?${new URLSearchParams({ room, error })}` } });

export const handler = define.handlers({
  async POST(ctx) {
    const config = readConfig();
    const problem = configError(config);
    if (problem) return new Response(problem, { status: 500 });
    const form = await ctx.req.formData();
    const room = String(form.get('room') ?? '');
    const name = String(form.get('name') ?? '').trim().slice(0, 64) || 'Guest';
    // Who: whoever knows the passcode. Replace this with your own sign-in.
    if (!samePasscode(String(form.get('passcode') ?? ''), config.passcode)) return back(room, 'Wrong passcode');
    // Which room: any valid name here. Decide it from your own data in your application.
    if (!ROOM_RE.test(room)) return back('lobby', 'Room: 1-128 characters of A-Z a-z 0-9 _ . : -');
    // The server picks the identity, so nobody can join as someone else.
    const identity = `guest-${crypto.randomUUID().slice(0, 8)}`;
    const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const headers = new Headers({ location: `/room/${encodeURIComponent(room)}` });
    setCookie(headers, {
      name: COOKIE,
      value: sealSession(config.apiSecret, { identity, name, room, exp }),
      path: '/',
      httpOnly: true,
      sameSite: 'Strict',
      maxAge: SESSION_SECONDS,
      secure: ctx.url.protocol === 'https:' || ctx.req.headers.get('x-forwarded-proto') === 'https',
    });
    return new Response(null, { status: 303, headers });
  },
});
