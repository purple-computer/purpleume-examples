// The chat as plain data: lines, the draft check, sending / sent / not sent,
// and when the composer is enabled. No React Native here, so the tests run it
// in Node.
import type { MessagesState, RoomMessageEvent } from '@purpleume/react-native';

/** Every line of this chat goes on one topic, so other kinds of messages can share the room. */
export const CHAT_TOPIC = 'chat';

/** Lines kept on screen. The room keeps no history, so neither does the app. */
export const MAX_LINES = 200;

/** A message is 1 to 4096 bytes of UTF-8. */
export const MAX_BYTES = 4096;

export type LineStatus = 'received' | 'sending' | 'sent' | 'failed';

/** One line of the chat. Replaced, never changed in place, so a row re-renders only when its line changes. */
export type ChatLine = {
  id: string;
  from: string;
  text: string;
  at: number;
  mine: boolean;
  status: LineStatus;
};

/** Bytes of a string in UTF-8, the unit of the 4096 limit. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Why a draft cannot be sent, or undefined when it can. */
export function draftError(text: string): string | undefined {
  if (text.trim() === '') return 'Type a message';
  if (utf8Length(text) > MAX_BYTES) return `At most ${MAX_BYTES} bytes`;
  return undefined;
}

/** Adds a line at the end and keeps the newest `max`. */
export function appendLine(lines: readonly ChatLine[], line: ChatLine, max = MAX_LINES): ChatLine[] {
  return [...lines, line].slice(-max);
}

/** The same list with one line's status changed. */
export function markLine(lines: readonly ChatLine[], id: string, status: LineStatus): ChatLine[] {
  return lines.map((l) => (l.id === id ? { ...l, status } : l));
}

/**
 * The line for a received message on the chat topic, or undefined for other
 * topics. No sender: your server sent it through the REST API.
 */
export function lineFromMessage(
  m: Pick<RoomMessageEvent, 'payload' | 'topic' | 'from' | 'participant' | 'sentAt'>,
  id: string,
): ChatLine | undefined {
  if (m.topic !== CHAT_TOPIC) return undefined;
  const from = m.from ? (m.participant?.name ?? m.from.identity) : 'Server';
  return { id, from, text: m.payload, at: m.sentAt, mine: false, status: 'received' };
}

/**
 * Whether the composer is enabled. sendMessage rejects with not_connected
 * unless messages are open, and the token must carry the message grant.
 */
export function canSend(state: MessagesState, allowed: boolean): boolean {
  return allowed && state === 'open';
}

/** The composer's placeholder for each state of the message connection. */
export function composerHint(state: MessagesState, allowed: boolean): string {
  if (state === 'open') return allowed ? 'Message everyone in the call' : 'Your token does not allow sending messages';
  if (state === 'connecting') return 'Connecting the chat...';
  if (state === 'unavailable') return 'Chat is not offered in this room';
  return 'Chat is off';
}

/** "14:05", local time. */
export function timeOf(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
