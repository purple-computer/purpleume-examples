// The lobby's shared state as plain functions (test/lobby.test.ts). Each
// player owns their own entry and sends it whole; the game server stays the
// authority when it starts the match.

export const LOBBY_TOPIC = 'lobby';
export const MATCH_TOPIC = 'match';
export const CHARACTERS = ['Knight', 'Ranger', 'Mage', 'Healer'] as const;
export type Character = (typeof CHARACTERS)[number];

export interface PlayerState {
  readonly character: Character | null;
  readonly ready: boolean;
}
export const NEW_PLAYER: PlayerState = { character: null, ready: false };

export type LobbyMessage = ({ readonly t: 'state' } & PlayerState) | { readonly t: 'hello' };

export function encode(m: LobbyMessage): string {
  return m.t === 'hello' ? '{"t":"hello"}' : JSON.stringify({ t: 'state', character: m.character, ready: m.ready });
}

/** A message of another player, checked, or null. */
export function decode(payload: string): LobbyMessage | null {
  try {
    const m = JSON.parse(payload);
    if (m?.t === 'hello') return { t: 'hello' };
    const character = m?.character === null || CHARACTERS.includes(m?.character) ? (m.character as Character | null) : undefined;
    if (m?.t === 'state' && character !== undefined && typeof m.ready === 'boolean') return { t: 'state', character, ready: m.ready && character !== null };
  } catch {
    // not JSON
  }
  return null;
}

/** Whether the host may start: two players or more, all ready. Players without an entry yet are not ready. */
export function canStart(identities: readonly string[], states: ReadonlyMap<string, PlayerState>): boolean {
  return identities.length >= 2 && identities.every((id) => states.get(id)?.ready);
}

/** The signed match in a message of the server, or null. A message with a sender is never the server's. */
export function matchFromServer(payload: string, hasSender: boolean): string | null {
  if (hasSender) return null;
  try {
    const m = JSON.parse(payload);
    return typeof m?.match === 'string' ? m.match : null;
  } catch {
    return null;
  }
}
