// Chat, moved from Chime real-time data messages to room messages.
//
// Was (Chime):
//   audioVideo.realtimeSendDataMessage('chat', { text }, 300000);
//   audioVideo.realtimeSubscribeToReceiveDataMessage('chat', (m) => show(m.senderExternalUserId, m.json()));
// Now the payload is a string you encode yourself, the topic is the same, and
// `from` is filled in by purpleUMe's servers, not by the sender. Messages are
// not kept for people who join later: the lifetime argument has no
// counterpart.

/** Keep the topic name you had, so the rest of the app does not change. */
export const CHAT_TOPIC = 'chat';
export const TEXT_MAX = 1000;

export interface ChatBody {
  text: string;
}

/** A room message carries a string of 1 to 4096 bytes. */
export function encodeChat(text: string): string {
  return JSON.stringify({ text: text.slice(0, TEXT_MAX) } satisfies ChatBody);
}

/**
 * A received payload, or null. Anyone whose token has the message grant can
 * send on any topic, so check the shape instead of trusting it.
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

/** Who sent a line, for the page. A message without `from` came from your server (REST API). */
export function senderLabel(from: { identity: string } | undefined, isLocal: boolean, names: ReadonlyMap<string, string>): string {
  if (isLocal) return 'You';
  if (!from) return 'Notice';
  return names.get(from.identity) ?? from.identity;
}
