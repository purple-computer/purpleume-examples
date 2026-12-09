// What used to go over RTCDataChannel, now on room message topics.
//
// The mesh app sent one JSON envelope per message on each peer's data channel:
//   conn.send({ type: 'chat', text })        // PeerJS: to every DataConnection
//   peer.send(JSON.stringify({ type, ... })) // simple-peer: to every peer
// With purpleUMe the room carries the message once, and the kind becomes the
// topic: the page listens per topic, and the token's `message` grant decides
// who may send at all.

export const TOPICS = {
  chat: 'chat', // a line of text, to everyone
  typing: 'typing', // "is typing", to everyone, at most every few seconds
  wave: 'wave', // a nudge to one person: the old conns[peerId].send(...)
} as const;

export type Kind = keyof typeof TOPICS;

export const TEXT_MAX = 1000;

export interface ChatBody {
  text: string;
}

/** The payload of a chat line. Room messages carry a string of at most 4096 bytes. */
export function encodeChat(text: string): string {
  return JSON.stringify({ text: text.slice(0, TEXT_MAX) } satisfies ChatBody);
}

/**
 * A received chat payload, or null. Anyone with the message grant can send
 * any topic, so the page checks the shape instead of trusting it.
 */
export function decodeChat(payload: string): ChatBody | null {
  try {
    const body = JSON.parse(payload) as unknown;
    if (typeof body !== 'object' || body === null) return null;
    const text = (body as { text?: unknown }).text;
    if (typeof text !== 'string' || text.trim() === '' || text.length > TEXT_MAX) return null;
    return { text };
  } catch {
    return null;
  }
}

/** Typing notices are throttled: one per this many milliseconds while typing. */
export const TYPING_EVERY_MS = 2500;
/** Someone stops "typing" this long after their last notice. */
export const TYPING_SHOWN_MS = 4000;

/** Whether to send another typing notice now. */
export function shouldSendTyping(lastSentAt: number, now: number): boolean {
  return now - lastSentAt >= TYPING_EVERY_MS;
}

/** The identities that sent a typing notice recently, apart from yours. */
export function typingNow(notices: readonly { identity: string; at: number }[], self: string, now: number): string[] {
  const last = new Map<string, number>();
  for (const n of notices) if (n.identity !== self) last.set(n.identity, Math.max(last.get(n.identity) ?? 0, n.at));
  return [...last].filter(([, at]) => now - at < TYPING_SHOWN_MS).map(([identity]) => identity);
}
