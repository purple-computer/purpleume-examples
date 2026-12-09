// The review list: the query for the REST API, and what the page shows.

export const CATEGORIES = ['sexual', 'violence', 'dangerous'];
/** Incidents are kept 90 days by default. */
export const MAX_DAYS = 90;
/** At most this many incidents per request; narrow the filters for more. */
export const MAX_INCIDENTS = 1000;

/** The filters of GET /api/incidents, checked, or an error message. */
export function parseQuery(params, isValidRoom, now = Date.now()) {
  const days = Number(params.get('days') ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) return { error: `days: 1 to ${MAX_DAYS}` };
  const category = params.get('category') || undefined;
  if (category !== undefined && !CATEGORIES.includes(category)) return { error: `category: one of ${CATEGORIES.join(', ')}` };
  const room = params.get('room') || undefined;
  if (room !== undefined && !isValidRoom(room)) return { error: 'room: not a room name' };
  return { since: new Date(now - days * 86_400_000).toISOString(), category, room };
}

/** One row of the list. */
export function row(incident) {
  return {
    id: incident.id,
    at: incident.createdAt,
    room: incident.room?.name ?? null,
    identity: incident.participant?.identity ?? null,
    source: incident.track?.source ?? null,
    category: incident.category,
    score: incident.score,
    action: incident.action,
  };
}

/** Incidents per identity, most first: who keeps getting flagged. */
export function repeatOffenders(rows) {
  const counts = new Map();
  for (const r of rows) {
    if (!r.identity) continue;
    const c = counts.get(r.identity) ?? { identity: r.identity, incidents: 0, categories: {}, last: r.at };
    c.incidents++;
    c.categories[r.category] = (c.categories[r.category] ?? 0) + 1;
    if (r.at > c.last) c.last = r.at;
    counts.set(r.identity, c);
  }
  return [...counts.values()].sort((a, b) => b.incidents - a.incidents || (a.last < b.last ? 1 : -1));
}
