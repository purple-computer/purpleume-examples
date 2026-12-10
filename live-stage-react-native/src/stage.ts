// The viewer's rules: who is shown on stage, what an answer of /api/me means,
// and what to do when the room ends. Type imports only, so the tests run it
// in Node.
import type { DisconnectReason } from '@purpleume/react-native';

import type { Place } from './api';

/** The host and the OBS broadcast come first on the stage. */
export const HOST_FIRST = ['host', 'studio'] as const;

export type OnStage = { identity: string; name?: string; publishing: boolean };

/**
 * Everyone on stage, in the order the app shows them: the host, the OBS
 * broadcast, then the guests by name. Viewers publish nothing, so they are
 * left out.
 */
export function stageOrder<T extends OnStage>(people: T[]): T[] {
  const rank = (p: T) => {
    const i = (HOST_FIRST as readonly string[]).indexOf(p.identity);
    return i < 0 ? HOST_FIRST.length : i;
  };
  return people.filter((p) => p.publishing).sort((a, b) => rank(a) - rank(b) || (a.name ?? '').localeCompare(b.name ?? ''));
}

/**
 * What to do with an answer of /api/me while the hand is up. On stage, the
 * removal by the host (the room's `disconnected`) moves the app instead.
 */
export function afterPoll(now: Place, server: Place): { kind: 'rejoin'; note: string } | { kind: 'move'; place: Place } | { kind: 'stay' } {
  if (now !== 'raised') return { kind: 'stay' };
  if (server === 'stage') return { kind: 'rejoin', note: 'The host brought you on stage.' };
  if (server !== now) return { kind: 'move', place: server };
  return { kind: 'stay' };
}

export type AfterDisconnect =
  | { kind: 'rejoin'; note: string; leaveStageFirst: boolean }
  | { kind: 'stop'; note: string };

/** What the room's end means for the viewer. */
export function afterDisconnect(reason: DisconnectReason, errorReason: string | undefined, place: Place): AfterDisconnect {
  if (errorReason === 'spending_limit') {
    return { kind: 'stop', note: 'The stream is not available right now: this site reached its monthly spending limit. Try again later.' };
  }
  if (reason === 'kicked' && place === 'stage') {
    if (errorReason === 'moderation') {
      return { kind: 'rejoin', note: 'Your video was flagged by moderation, so you are back in the audience.', leaveStageFirst: true };
    }
    // The host sent the guest back: the server has already moved them to the
    // audience, so the next token is view-only.
    return { kind: 'rejoin', note: 'The host sent you back to the audience.', leaveStageFirst: false };
  }
  return { kind: 'stop', note: `Disconnected: ${reason}${errorReason ? ` (${errorReason})` : ''}.` };
}
