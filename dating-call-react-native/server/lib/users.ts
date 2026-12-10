// A stand-in for your users and your matching. In your application, the user
// comes from your sign-in and "may these two call each other" from your own
// matches table.

export type User = { id: string; name: string };

export const USERS: readonly User[] = [
  { id: 'alex', name: 'Alex' },
  { id: 'sam', name: 'Sam' },
];

export function findUser(id: string): User | undefined {
  return USERS.find((u) => u.id === id);
}

/** The people this user is matched with, and so may call. Here everyone is matched with everyone else. */
export function matchesOf(userId: string): User[] {
  return USERS.filter((u) => u.id !== userId);
}

export function areMatched(a: string, b: string): boolean {
  return a !== b && matchesOf(a).some((u) => u.id === b);
}
