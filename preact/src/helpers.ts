// Small pieces of the page with no Preact and no SDK in them, so the tests
// can call them directly.

/** One-to-one (the other person large, you small) up to two people, a grid above. */
export function layoutFor(people: number): 'solo' | 'pair' | 'grid' {
  if (people <= 1) return 'solo';
  return people === 2 ? 'pair' : 'grid';
}

/** The room from the link (?room=support-42), or '' when it has none or a bad one. */
export function roomFromLink(search: string): string {
  const room = (new URLSearchParams(search).get('room') ?? '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{2,39}$/.test(room) ? room : '';
}

/** A line about the network for the name screen, from measureRtt results. */
export function describeRtt(best: { name: string; rttMs: number } | null): string {
  if (!best) return 'Could not reach purpleUMe from this network. Check the connection before you join.';
  const ms = Math.round(best.rttMs);
  const verdict = ms < 100 ? 'good for a call' : ms < 250 ? 'fine for a call' : 'slow: expect a delay';
  return `Round trip to ${best.name}: ${ms} ms (${verdict}).`;
}

/** A message for a caught error, by its code (PurpleumeError has one). */
export function describeError(err: unknown): string {
  const e = err as { code?: string; limit?: string; message?: string } | null;
  if (e?.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
  if (e?.code === 'limit_exceeded' && e.limit === 'room_participants') return 'This room is full.';
  if (e?.code === 'unauthorized' || e?.code === 'invalid_token') return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
  if (e?.code) return `${e.code}: ${e.message ?? ''}`;
  return err instanceof Error ? err.message : String(err);
}
