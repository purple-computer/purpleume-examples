// The session: a signed cookie with a user id and a display name, in place of
// your sign-in. The .server.ts suffix keeps this file, and the secret it
// reads, out of the browser bundle: React Router refuses to build if browser
// code imports it.
import { createHmac, randomUUID } from 'node:crypto';

import { createCookieSessionStorage, redirect } from 'react-router';

export interface User {
  id: string;
  name: string;
}

type SessionData = { userId: string; name: string };

let storage: ReturnType<typeof createCookieSessionStorage<SessionData>> | undefined;

/** The session storage, made on first use so a missing secret is reported per request. */
export function sessions() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) throw new Response('Set PURPLEUME_API_SECRET on the server', { status: 500 });
  // The cookie key is derived from the API key secret, so the example needs no
  // second secret. Use a session secret of your own in your application.
  const secret = createHmac('sha256', apiSecret).update('remix session').digest('base64url');
  return (storage ??= createCookieSessionStorage<SessionData>({
    cookie: {
      name: '__session',
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24,
      secure: process.env.NODE_ENV === 'production',
      secrets: [secret],
    },
  }));
}

/** The signed-in user, or null. */
export async function getUser(request: Request): Promise<User | null> {
  const session = await sessions().getSession(request.headers.get('cookie'));
  const id = session.get('userId');
  const name = session.get('name');
  return id && name ? { id, name } : null;
}

/** The signed-in user, or a redirect to the lobby. */
export async function requireUser(request: Request, roomId?: string): Promise<User> {
  const user = await getUser(request);
  if (!user) throw redirect(roomId ? `/?room=${encodeURIComponent(roomId)}` : '/');
  return user;
}

/** A Set-Cookie header that signs in with this name, keeping the id of an earlier visit. */
export async function signIn(request: Request, name: string): Promise<string> {
  const session = await sessions().getSession(request.headers.get('cookie'));
  if (!session.get('userId')) session.set('userId', `user-${randomUUID()}`);
  session.set('name', name);
  return sessions().commitSession(session);
}
