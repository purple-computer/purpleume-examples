// Vonage signals, as room messages.
//
// A Vonage signal had a `type` (up to 128 characters) and `data` (up to 8 kB),
// sent to the whole session or to one connection. A purpleUMe message has a
// `topic` (1 to 64 of A-Z a-z 0-9 _ . : -) and a payload (1 to 4096 bytes),
// sent to the room or to up to 16 identities.

/** Keep the signal type you had as the topic, if it fits the topic rules. */
export const SIGNAL_TYPE = 'chat';
export const TEXT_MAX = 1000;

export function encodeSignal(text: string): string {
  return JSON.stringify({ text: text.slice(0, TEXT_MAX) });
}

/**
 * A received payload, or null. Anyone whose token has the message grant can
 * send on any topic, so check the shape instead of trusting it.
 */
export function decodeSignal(payload: string): { text: string } | null {
  try {
    const text = (JSON.parse(payload) as { text?: unknown } | null)?.text;
    return typeof text === 'string' && text.trim() !== '' && text.length <= TEXT_MAX ? { text } : null;
  } catch {
    return null;
  }
}

/** Whether a Vonage signal type can stay as it is as a topic. */
export function typeFitsTopic(type: string): boolean {
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(type);
}
