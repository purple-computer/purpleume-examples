// Captions from `transcript` messages, without React: what is accepted, and
// how partial text turns into final lines. The form of the payload is the one
// in the docs (Join from Go and Python > Messages):
//   {"segment": "12", "text": "Hello", "final": true, "speaker": "user-42", "language": "en"}

/** The topic captioning programs send on. */
export const TRANSCRIPT_TOPIC = 'transcript';
/**
 * The identity your captioning participant joins with. /api/token gives
 * browsers `user-...` identities only, so no page can send as it.
 */
export const CAPTIONER_IDENTITY = 'captioner';
/** Final lines kept in memory; the oldest go first. */
export const KEEP = 500;
const MAX_TEXT = 1000;

export interface Caption {
  /** Sender and segment: text with the same key replaces the earlier text. */
  key: string;
  text: string;
  final: boolean;
  /** Who spoke: the payload's speaker, or the sender. */
  speaker: string;
  language?: string;
  /** When the first text of the segment arrived (ms since 1970). */
  startedAt: number;
}

/** What `useRoomEvent('message')` passes, reduced to what is read here. */
export interface TranscriptMessage {
  payload: string;
  topic?: string;
  from?: { identity: string };
  sentAt: number;
}

/**
 * A caption from a message, or null. Accepted: the transcript topic, sent by
 * your server (no `from`) or by the captioning participant. Anybody else could
 * send anything on any topic, so their messages are dropped.
 */
export function parseTranscript(m: TranscriptMessage): Caption | null {
  if (m.topic !== TRANSCRIPT_TOPIC) return null;
  if (m.from && m.from.identity !== CAPTIONER_IDENTITY) return null;
  let p: unknown;
  try {
    p = JSON.parse(m.payload);
  } catch {
    return null;
  }
  if (!p || typeof p !== 'object') return null;
  const { segment, text, final, speaker, language } = p as Record<string, unknown>;
  if (typeof text !== 'string' || (typeof segment !== 'string' && typeof segment !== 'number')) return null;
  const sender = m.from?.identity ?? 'server';
  return {
    key: `${sender}/${segment}`,
    text: text.slice(0, MAX_TEXT),
    final: final === true,
    speaker: typeof speaker === 'string' && speaker ? speaker : sender,
    language: typeof language === 'string' && language ? language : undefined,
    startedAt: m.sentAt,
  };
}

export interface CaptionState {
  /** Keys in the order their segments started. */
  order: string[];
  byKey: Record<string, Caption>;
}

export const EMPTY: CaptionState = { order: [], byKey: {} };

/**
 * Adds a caption: a new segment goes to the end, text for a known segment
 * replaces it in place, and a final segment does not change any more.
 */
export function addCaption(state: CaptionState, c: Caption): CaptionState {
  const old = state.byKey[c.key];
  if (old?.final) return state;
  if (old && old.text === c.text && old.final === c.final) return state;
  const byKey = { ...state.byKey, [c.key]: old ? { ...c, startedAt: old.startedAt } : c };
  let order = old ? state.order : [...state.order, c.key];
  // Long calls: drop the oldest final lines beyond KEEP.
  if (order.length > KEEP) {
    const drop = new Set(order.slice(0, order.length - KEEP).filter((k) => byKey[k].final));
    if (drop.size) {
      order = order.filter((k) => !drop.has(k));
      for (const k of drop) delete byKey[k];
    }
  }
  return { order, byKey };
}

/** The last `n` segments, partial or final: what the caption bar shows. */
export function latest(state: CaptionState, n = 2): Caption[] {
  return state.order.slice(-n).map((k) => state.byKey[k]);
}

/** Final segments only, oldest first: the transcript. */
export function finals(state: CaptionState): Caption[] {
  return state.order.map((k) => state.byKey[k]).filter((c) => c.final);
}
