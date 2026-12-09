// The demo users of the Credentials provider. In your app they are the users
// Auth.js keeps in your database through its adapter, signed in with the
// providers you already use.
import { createHash, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors';

export type User = { id: string; email: string; name: string };

export const DEMO_USERS: readonly User[] = [
  { id: 'u_ada', email: 'ada@example.com', name: 'Ada' },
  { id: 'u_bob', email: 'bob@example.com', name: 'Bob' },
  { id: 'u_cyd', email: 'cyd@example.com', name: 'Cyd' },
];

/** The authorize function of the Credentials provider: a demo user and DEMO_PASSCODE, or null. */
export function authorizeDemo(credentials: Partial<Record<string, unknown>>): User | null {
  const want = process.env.DEMO_PASSCODE ?? '';
  if (want.length < 12) throw new ConfigError('Set DEMO_PASSCODE (12 or more characters, see .env.example).');
  const email = typeof credentials.email === 'string' ? credentials.email.trim().toLowerCase() : '';
  const password = typeof credentials.password === 'string' ? credentials.password : '';
  const digest = (s: string) => createHash('sha256').update(s).digest();
  const user = DEMO_USERS.find((u) => u.email === email);
  return user && timingSafeEqual(digest(password), digest(want)) ? user : null;
}
