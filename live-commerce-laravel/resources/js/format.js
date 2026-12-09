// Small helpers of the show page, kept apart so that they can be tested.

/** True for the host's identity: the server puts the role first. */
export const isHost = (identity) => typeof identity === 'string' && identity.startsWith('host-');

/** Prices are in the currency's smallest unit: cents for USD, yen for JPY. */
export function price(card, locale) {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: card.currency.toUpperCase() });
  return format.format(card.price / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

/** The stock line under a card. */
export function stockLine(card) {
  return card.stock > 0 ? `${card.stock} left · ${card.sold} sold` : 'Sold out';
}

/**
 * What a message means for the page, or null to ignore it. The product card
 * counts only without `from` (sent by your server through the REST API), a pin
 * only from the host's page, a comment only from a participant.
 */
export function readMessage({ topic, payload, from, participant }) {
  if (topic === 'product' && !from) {
    const card = parse(payload);
    return card ? { kind: 'card', card } : null;
  }
  if (topic === 'comment' && from) {
    return { kind: 'comment', comment: { from: participant?.name ?? from.identity, identity: from.identity, text: String(payload).slice(0, 200) } };
  }
  if (topic === 'pin' && from && isHost(from.identity)) {
    const pin = parse(payload);
    return pin ? { kind: 'pin', pin } : null;
  }
  return null;
}

function parse(payload) {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}
