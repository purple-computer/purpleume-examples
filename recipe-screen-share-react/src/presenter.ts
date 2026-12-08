import type { TrackReference } from '@purpleume/react';

/**
 * Who is on the stage: the first screen track in the room. Derived from the
 * tracks, so someone who joins during a share sees it at once.
 */
export function presenterOf(screens: readonly TrackReference[]): TrackReference | undefined {
  return screens[0];
}

/**
 * Two people pressed Share at the same moment: both screens are published.
 * Every page decides the same way, by identity, which one stops.
 */
export function shouldYield(screens: readonly TrackReference[], myIdentity: string): boolean {
  const mine = screens.some((s) => s.participant.isLocal);
  return mine && screens.some((s) => !s.participant.isLocal && s.participant.identity < myIdentity);
}
