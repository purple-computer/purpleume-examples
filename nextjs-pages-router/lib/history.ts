// The call history, from room.started and room.finished webhooks. Kept in
// memory: on Vercel each instance has its own, so store it in your database.
import type { WebhookEvent } from '@purpleume/server';

export type Call = {
  room: string;
  sid: string;
  startedAt?: string;
  finishedAt?: string;
  durationSeconds?: number;
  peakParticipants?: number;
};

// On globalThis: Next.js bundles each page and each API route on its own, so
// a plain module variable would give the webhook route and the history page
// two different maps.
const store = ((globalThis as { __callHistory?: { calls: Map<string, Call>; seen: Set<string> } }).__callHistory ??= {
  calls: new Map(), // by room sid: a room name can be used again
  seen: new Set(),
});
const { calls, seen } = store;

/** Records one event. Returns false for a delivery already handled. */
export function record(event: WebhookEvent): boolean {
  if (seen.has(event.id)) return false;
  seen.add(event.id);
  if (event.type !== 'room.started' && event.type !== 'room.finished') return true;
  const { room, usage } = event.data;
  const at = new Date(event.created * 1000).toISOString();
  const call = calls.get(room.sid) ?? { room: room.name, sid: room.sid };
  if (event.type === 'room.started') call.startedAt = at;
  else {
    call.finishedAt = at;
    call.durationSeconds = usage?.durationSeconds;
    call.peakParticipants = usage?.peakParticipants;
  }
  calls.set(room.sid, call);
  return true;
}

/** Newest first. */
export function history(): Call[] {
  const key = (c: Call) => c.startedAt ?? c.finishedAt ?? '';
  return [...calls.values()].sort((a, b) => key(b).localeCompare(key(a)));
}

export function clearHistory(): void {
  calls.clear();
  seen.clear();
}
