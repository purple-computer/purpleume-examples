// A stand-in for your sign-in: pick Alex or Sam. The cookie is not signed, so
// anyone can be anyone. In your application, replace this file with your own
// session check.
import type { H3Event } from 'h3';
import { deleteCookie, getCookie, setCookie } from 'h3';

import { findUser } from './users';
import type { User } from './users';

const COOKIE = 'dating-call-user';

export function signInAs(event: H3Event, userId: string): User | null {
  const user = findUser(userId);
  if (!user) return null;
  setCookie(event, COOKIE, user.id, { httpOnly: true, sameSite: 'lax', secure: !import.meta.dev, path: '/' });
  return user;
}

export function signOut(event: H3Event): void {
  deleteCookie(event, COOKIE, { path: '/' });
}

export function getUser(event: H3Event): User | null {
  const id = getCookie(event, COOKIE);
  return (id && findUser(id)) || null;
}
