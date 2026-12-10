// The show's rules for room messages, kept apart from the views so that the
// tests run them in Node. They are those of the web page
// (../live-commerce/app/show.tsx), so phones and browsers agree.

/** What viewers see on the card under the video (topic "product"), built by the server. */
export interface Card {
  id: string;
  name: string;
  /** In the smallest unit of the currency (cents for USD, yen for JPY). */
  price: number;
  currency: string;
  stock: number;
  sold: number;
}

export type Comment = { key: number; from: string; identity: string; text: string };
export type Pinned = { from: string; text: string };

/** Comments kept on screen. */
export const MAX_COMMENTS = 50;
/** Longest comment, in characters, as on the web page. */
export const COMMENT_LENGTH = 200;

/** Identities start with the role: host-..., viewer-... */
export const isHost = (identity: string) => identity.startsWith('host-');

/** One room message, as the SDK hands it over. `from` is absent on messages from your server (the REST API). */
export type Incoming = { topic?: string; payload: string; from?: { identity: string }; name?: string };

/** What a message changes on the screen, or null when it is to be ignored. */
export type Change = { card: Card } | { comment: Omit<Comment, 'key'> } | { pinned: Pinned } | null;

export function readMessage(m: Incoming): Change {
  // The card comes from your server only: no `from`. A viewer cannot put a
  // made-up card on other screens.
  if (m.topic === 'product') {
    if (m.from) return null;
    const card = parse(m.payload);
    return isCard(card) ? { card } : null;
  }
  if (m.topic === 'comment' && m.from) {
    return { comment: { from: m.name ?? m.from.identity, identity: m.from.identity, text: m.payload.slice(0, COMMENT_LENGTH) } };
  }
  // A pin counts only when the host sent it; purpleUMe fills in `from`.
  if (m.topic === 'pin' && m.from && isHost(m.from.identity)) {
    const p = parse(m.payload) as Partial<Pinned> | null;
    if (typeof p?.from === 'string' && typeof p.text === 'string') return { pinned: { from: p.from, text: p.text.slice(0, COMMENT_LENGTH) } };
  }
  return null;
}

/** The comment list with one more, the oldest dropped past MAX_COMMENTS. */
export function addComment(list: readonly Comment[], comment: Comment): Comment[] {
  return [...list.slice(-(MAX_COMMENTS - 1)), comment];
}

/** A price for people, in the card's currency. Prices are in the currency's smallest unit. */
export function price(card: Pick<Card, 'price' | 'currency'>, locale?: string): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: card.currency.toUpperCase() });
  return format.format(card.price / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

/** The stock line of a card. */
export function stockLine(card: Pick<Card, 'stock' | 'sold'>): string {
  return card.stock > 0 ? `${card.stock} left · ${card.sold} sold` : 'Sold out';
}

function isCard(v: unknown): v is Card {
  const c = v as Partial<Card> | null;
  return (
    typeof c?.id === 'string' &&
    typeof c.name === 'string' &&
    typeof c.price === 'number' &&
    typeof c.currency === 'string' &&
    typeof c.stock === 'number' &&
    typeof c.sold === 'number'
  );
}

function parse(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}
