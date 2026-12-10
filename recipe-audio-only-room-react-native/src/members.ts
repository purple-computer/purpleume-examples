// The member list of the voice room, from the room's participants. Kept apart
// from the views so it can be tested without a room.

export type MemberState = 'speaking' | 'muted' | 'listening';

export interface Member {
  identity: string;
  name: string;
  state: MemberState;
  isYou: boolean;
}

export const stateLabel: Record<MemberState, string> = {
  speaking: 'Microphone on',
  muted: 'Muted',
  listening: 'Listening',
};

/** `mic` is the person's microphone publication, if they published one. */
export const stateOf = (mic: { muted: boolean } | undefined): MemberState =>
  mic === undefined ? 'listening' : mic.muted ? 'muted' : 'speaking';

/** You first, then everyone else by name. */
export function sortMembers(members: Iterable<Member>): Member[] {
  return [...members].sort((a, b) => {
    if (a.isYou !== b.isYou) return a.isYou ? -1 : 1;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
}

/** The line under the room's name. */
export function roomLine(count: number, reconnecting: boolean): string {
  if (reconnecting) return 'Reconnecting...';
  return count === 1 ? 'Only you so far' : `${count} people in the room`;
}
