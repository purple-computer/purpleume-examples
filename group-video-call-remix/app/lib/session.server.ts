// A stand-in for your sign-in: who the attendee is, in a signed session
// cookie. The browser can read nothing from it and change nothing in it.
// What matters is that the server, not the browser, decides the identity.
import { createHmac } from 'node:crypto';

import { createCookieSessionStorage } from 'react-router';

import { apiSecret } from './config.server';

export type Attendee = { meeting: string; identity: string; name: string };

let storage: ReturnType<typeof createCookieSessionStorage<Attendee>> | undefined;

/** The session storage, made on first use so a missing secret is reported per request. */
function sessions() {
  // The cookie key is derived from the API key secret, so the example needs
  // no second secret. Use a session secret of your own in your application.
  const secret = createHmac('sha256', apiSecret()).update('group-video-call-remix session').digest('base64url');
  return (storage ??= createCookieSessionStorage<Attendee>({
    cookie: {
      name: '__meeting',
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 12 * 3600,
      secure: process.env.NODE_ENV === 'production',
      secrets: [secret],
    },
  }));
}

/** The attendee of this meeting, or null (no cookie, a forged one, or the cookie of another meeting). */
export async function attendeeOf(request: Request, meeting: string): Promise<Attendee | null> {
  const session = await sessions().getSession(request.headers.get('cookie'));
  const identity = session.get('identity');
  const name = session.get('name');
  // A cookie from another meeting does not open this one.
  if (!identity || !name || session.get('meeting') !== meeting) return null;
  return { meeting, identity, name };
}

/** A Set-Cookie header for a new attendee of this meeting, with a server-made identity. */
export async function join(request: Request, meeting: string, name: string): Promise<string> {
  const session = await sessions().getSession(request.headers.get('cookie'));
  session.set('meeting', meeting);
  session.set('identity', `u-${crypto.randomUUID()}`);
  session.set('name', name);
  return sessions().commitSession(session);
}
