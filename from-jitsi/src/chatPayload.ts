// Chat, moved from Jitsi's chat (XMPP messages through Prosody) to room
// messages.
//
// Was (lib-jitsi-meet):
//   conference.sendTextMessage(text);
//   conference.on(JitsiConferenceEvents.MESSAGE_RECEIVED, (id, text) => ...);
// or, with the iframe API, Jitsi Meet's own chat panel. Now your page sends a
// string on a topic, and `from` is filled in by purpleUMe's servers, not by
// the sender.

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
