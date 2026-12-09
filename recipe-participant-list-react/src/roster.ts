// How to word the participant list. No SDK import: the panel passes the
// SDK's state in, and the tests pass plain objects of the same shape.
import type { ParticipantState, TrackState } from '@purpleume/react';
import type { ConnectionQuality } from '@purpleume/rtc';

export type SourceState = 'on' | 'muted' | 'off';

/** 'on', 'muted' or 'off' (not published) for one track of a participant. */
export function sourceState(track: Pick<TrackState, 'muted'> | undefined): SourceState {
  if (!track) return 'off';
  return track.muted ? 'muted' : 'on';
}

/** The name to show: the token's name, else the identity. */
export function displayName(p: Pick<ParticipantState, 'name' | 'identity'>): string {
  return p.name || p.identity;
}

/** The people whose name contains the search, ignoring case; everyone for an empty search. */
export function filterByName<T extends Pick<ParticipantState, 'name' | 'identity'>>(people: readonly T[], search: string): readonly T[] {
  const q = search.trim().toLocaleLowerCase();
  return q ? people.filter((p) => displayName(p).toLocaleLowerCase().includes(q)) : people;
}

/**
 * A line for the activity log when someone leaves, from participantLeft's
 * reason. The reasons may grow in later versions, so there is a default.
 */
export function leftNotice(name: string, reason: string | undefined): string {
  switch (reason) {
    case 'left': return `${name} left the call`;
    case 'kicked': return `${name} was removed from the call`;
    case 'banned': return `${name} was removed and cannot rejoin`;
    case 'moderation': return `${name} was removed by moderation`;
    case 'timeout': return `${name} lost their connection`;
    case 'replaced': return `${name} joined again from another device`;
    case 'reconnect': return `${name} left while you were reconnecting`;
    case 'server_restart': return `${name} is reconnecting`;
    case 'account_suspended': return `${name} was disconnected`;
    default: return `${name} left`;
  }
}

/** Words for the connection quality dot, for screen readers and tooltips. */
export const QUALITY: Record<ConnectionQuality, string> = {
  excellent: 'Excellent connection',
  good: 'Good connection',
  poor: 'Poor connection',
  lost: 'Connection lost',
};

/** The newest lines of the activity log, newest last. */
export const LOG_KEEP = 20;
export function addLine(log: readonly LogLine[], text: string, at: number, id: number): readonly LogLine[] {
  return [...log, { id, text, at }].slice(-LOG_KEEP);
}
export interface LogLine {
  readonly id: number;
  readonly text: string;
  readonly at: number;
}
