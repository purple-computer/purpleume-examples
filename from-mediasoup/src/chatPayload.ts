// Chat, moved from mediasoup data channels (SCTP) to room messages.
//
// Was (mediasoup-client):
//   const dataProducer = await sendTransport.produceData({ label: 'chat', ordered: true });
//   dataProducer.send(JSON.stringify({ text }));
//   dataConsumer.on('message', (data) => show(dataConsumer.appData.peerId, JSON.parse(data)));
// Now the label becomes the topic, there are no data producers or consumers
// to create per peer, and `from` is filled in by purpleUMe's servers, not by
// the sender or your appData. Messages are not kept for people who join later.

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
