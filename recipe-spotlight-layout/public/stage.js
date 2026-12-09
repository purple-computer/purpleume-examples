// What goes on the stage. No DOM and no SDK here, so the tests can run it in Node.

/** The topic of the host's spotlight messages. */
export const TOPIC = 'spotlight';

/**
 * The key of the tile for the stage, or undefined with no tiles to show.
 *
 * tiles: [{ key, identity, source: 'camera' | 'screen', isLocal, order, live }]
 *   order: when the tile appeared (lower is earlier); live: false while the
 *   camera is muted.
 * pin: the key this viewer clicked, or undefined.
 * spotlight: the identity the host put on the stage, or undefined.
 *
 * In order: your own pin, the host's spotlight (their screen share if they
 * have one), anyone else's screen share, then whoever showed up first.
 */
export function chooseStage({ tiles, pin, spotlight }) {
  const live = tiles.filter((t) => t.live);
  const first = (list) => [...list].sort((a, b) => a.order - b.order)[0]?.key;
  if (pin && live.some((t) => t.key === pin)) return pin;
  if (spotlight) {
    const theirs = live.filter((t) => t.identity === spotlight);
    const pick = first(theirs.filter((t) => t.source === 'screen')) ?? first(theirs);
    if (pick) return pick;
  }
  return (
    first(live.filter((t) => t.source === 'screen' && !t.isLocal)) ??
    first(live.filter((t) => !t.isLocal)) ??
    first(live)
  );
}

/** The message a host sends: the identity on the stage, or null to clear it. */
export function spotlightPayload(identity) {
  return JSON.stringify({ identity: identity ?? null });
}

/**
 * The identity in a spotlight message, null for "cleared", or undefined when
 * the message is not one to follow. Only hosts may move the spotlight: their
 * identities start with "host-". A message without a sender came from your
 * own server through the REST API.
 */
export function readSpotlight({ payload, topic, from }) {
  if (topic !== TOPIC) return undefined;
  if (from && !from.identity.startsWith('host-')) return undefined;
  let body;
  try {
    body = JSON.parse(payload);
  } catch {
    return undefined;
  }
  if (body?.identity === null) return null;
  return typeof body?.identity === 'string' && body.identity.length <= 128 ? body.identity : undefined;
}
