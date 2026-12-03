// A stand-in for your sign-in. The cookie is not signed, so a user could edit
// it: in your application, replace this file with your own session check.
import { cookies } from 'next/headers';

export type User = { id: string; name: string };

const COOKIE = 'example-user';

export async function signInAs(name: string): Promise<void> {
  // Keep the id: a call in another tab needs it to get a new token.
  const id = (await getUser())?.id ?? `user-${crypto.randomUUID()}`;
  const user: User = { id, name };
  (await cookies()).set(COOKIE, JSON.stringify(user), { httpOnly: true, sameSite: 'lax' });
}

export async function getUser(): Promise<User | null> {
  const value = (await cookies()).get(COOKIE)?.value;
  if (!value) return null;
  try {
    const user = JSON.parse(value);
    return typeof user?.id === 'string' && typeof user?.name === 'string' ? user : null;
  } catch {
    return null;
  }
}
