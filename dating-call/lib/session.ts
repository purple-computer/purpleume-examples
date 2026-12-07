// A stand-in for your sign-in: pick Alex or Sam. The cookie is not signed, so
// anyone can be anyone. In your application, replace this file with your own
// session check.
import { cookies } from 'next/headers';

import { findUser } from './users';
import type { User } from './users';

const COOKIE = 'dating-call-user';

export async function signInAs(userId: string): Promise<void> {
  if (!findUser(userId)) return;
  (await cookies()).set(COOKIE, userId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  });
}

export async function signOut(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

export async function getUser(): Promise<User | null> {
  const id = (await cookies()).get(COOKIE)?.value;
  return (id && findUser(id)) || null;
}
