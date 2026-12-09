// The channels of the community. Each one is a purpleUMe room with a fixed
// name, always open: the room starts when the first member clicks the channel
// and ends when the last one leaves. In your app they come from your
// database, with the roles of your own accounts.

export type Role = 'member' | 'moderator';

export type Channel = {
  id: string;
  name: string;
  /** Who may join. */
  join: readonly Role[];
  /** Who may speak; everyone else who may join listens. */
  speak: readonly Role[];
};

export const CHANNELS: readonly Channel[] = [
  { id: 'general', name: 'General', join: ['member', 'moderator'], speak: ['member', 'moderator'] },
  { id: 'help', name: 'Help', join: ['member', 'moderator'], speak: ['member', 'moderator'] },
  { id: 'stage', name: 'Stage (moderators speak)', join: ['member', 'moderator'], speak: ['moderator'] },
  { id: 'mods', name: 'Moderators only', join: ['moderator'], speak: ['moderator'] },
];

export const channelById = (id: string) => CHANNELS.find((c) => c.id === id);
export const roomOf = (c: Channel) => `voice-${c.id}`;
export const canJoin = (role: Role, c: Channel) => c.join.includes(role);
export const canSpeak = (role: Role, c: Channel) => c.speak.includes(role);
/** The channels a member sees in the sidebar. */
export const visibleChannels = (role: Role) => CHANNELS.filter((c) => canJoin(role, c));
