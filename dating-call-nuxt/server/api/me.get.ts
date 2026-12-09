import { getUser } from '../lib/session';
import { matchesOf } from '../lib/users';
import type { User } from '../lib/users';

// GET /api/me: who is signed in, and the people they may call.
export default defineEventHandler((event): { user: User | null; matches: User[] } => {
  setHeader(event, 'cache-control', 'no-store');
  const user = getUser(event);
  return { user, matches: user ? matchesOf(user.id) : [] };
});
