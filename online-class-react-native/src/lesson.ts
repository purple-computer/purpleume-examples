// The class's rules on the student's side: the class code, what a message
// from the server means, and what the app says. Type imports only, so the
// tests run it in Node.
import type { DisconnectReason } from '@purpleume/react-native';

/** The teacher's identity, set by the server. */
export const TEACHER = 'teacher';

/** Message topics shared with the teacher's web page. */
export const TOPIC = { chat: 'chat', hand: 'hand', speak: 'speak' } as const;

/** The six-character class code as typed: spaces gone, capital letters. Empty when it cannot be a code. */
export function cleanCode(input: string): string {
  const code = input.replace(/\s+/g, '').toUpperCase();
  return /^[A-HJ-NP-Z2-9]{6}$/.test(code) ? code : '';
}

/** The payload a student sends the teacher on the hand topic. */
export function handPayload(raised: boolean): string {
  return JSON.stringify({ raised });
}

/**
 * A message on the speak topic. Only the server sends these, without `from`:
 * a message from another participant on this topic is ignored. Returns
 * whether the student may now speak, or null when the message is not one to
 * act on.
 */
export function speakDecision(payload: string, from: unknown): boolean | null {
  if (from) return null;
  try {
    const allowed = (JSON.parse(payload) as { allowed?: unknown }).allowed;
    return typeof allowed === 'boolean' ? allowed : null;
  } catch {
    return null;
  }
}

export function speakNote(allowed: boolean): string {
  return allowed ? 'The teacher let you speak.' : 'The teacher stopped you speaking.';
}

/** Who wrote a chat line, as the list shows it. */
export function chatAuthor(identity: string, name: string | undefined): string {
  return identity === TEACHER ? 'Teacher' : name || 'A student';
}

export const MUTED_BY_TEACHER = 'The teacher has muted your microphone.';

/** What happened when the room ended, and whether the class is over. */
export function afterDisconnect(reason: DisconnectReason): { over: boolean; note: string } {
  switch (reason) {
    case 'room_closed':
      return { over: true, note: 'The class has ended.' };
    case 'kicked':
      return { over: false, note: 'You were removed from the class.' };
    case 'replaced':
      return { over: false, note: 'You opened the class on another device.' };
    default:
      return { over: false, note: `Disconnected: ${reason}.` };
  }
}
