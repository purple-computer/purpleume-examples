// The town hall's rules, apart from the routes so that they can be tested.

/** One town hall at a time, in one room. Use one room name per event in your app. */
export const ROOM = 'town-hall';

export type Role = 'host' | 'employee';
export type Member = { role: Role; identity: string; name: string };

/**
 * Identities are made by the server, so a page can tell a host from the
 * identity of a message's sender: nobody can choose an identity that starts
 * with "host-".
 */
export function newIdentity(role: Role): string {
  return `${role === 'host' ? 'host' : 'e'}-${crypto.randomUUID()}`;
}

export function isHost(identity: string | undefined): boolean {
  return identity?.startsWith('host-') ?? false;
}

/** A question as typed: one paragraph, at most 280 characters. */
export function cleanQuestion(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 280);
}

/** What the server sends to everyone with the topic "on-screen". */
export type OnScreen = { question: string; asker: string } | { question: null };
