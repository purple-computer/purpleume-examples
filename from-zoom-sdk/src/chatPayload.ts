// Chat, moved from the Zoom Video SDK's chat client to room messages.
//
// Was:
//   const chat = client.getChatClient();
//   chat.sendToAll(text);                  // everyone
//   chat.send(text, userId);               // one person
//   client.on('chat-on-message', (m) => show(m.sender.name, m.message));
// Now your page sends a string on a topic, to everyone or with `to` to one
// identity, and `from` is filled in by purpleUMe's servers, not by the
// sender. The history Zoom kept (chat.getHistory()) has no counterpart:
// messages are not stored.

/** The topic of the chat. Other kinds of messages get their own topic. */
export const CHAT_TOPIC = 'chat';
export const TEXT_MAX = 1000;

export interface ChatBody {
  text: string;
  /** The sender sent it to one person (was: chat.send(text, userId)). Shown only; `to` did the work. */
  private?: true;
}

/** A room message carries a string of 1 to 4096 bytes. */
export function encodeChat(text: string, isPrivate = false): string {
  const body: ChatBody = { text: text.slice(0, TEXT_MAX) };
  if (isPrivate) body.private = true;
  return JSON.stringify(body);
}

/**
 * A received payload, or null. Anyone whose token has the message grant can
 * send on any topic, so check the shape instead of trusting it.
 */
export function decodeChat(payload: string): ChatBody | null {
  try {
    const body = JSON.parse(payload) as unknown;
    if (typeof body !== 'object' || body === null) return null;
    const { text, private: isPrivate } = body as { text?: unknown; private?: unknown };
    if (typeof text !== 'string' || text.trim() === '' || text.length > TEXT_MAX) return null;
    return isPrivate === true ? { text, private: true } : { text };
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
