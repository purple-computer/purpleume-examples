// Groups and their members: your data, not purpleUMe's. purpleUMe only sees a
// room name made from the group id and an identity made from the user id.
import type { Kv } from './kv';

export interface Group {
  id: string;
  title: string;
  /** The user who may add and remove members. */
  owner: string;
  members: string[];
}

/** The demo data, written to the store the first time a group is read. */
export const SEED: Group[] = [
  { id: 'design', title: 'Design team', owner: 'ana', members: ['ana', 'bo'] },
  { id: 'sales', title: 'Sales team', owner: 'bo', members: ['bo', 'chen'] },
];

/** The room of a group. Made from your id, never from what the browser sends. */
export const roomOf = (groupId: string) => `group-${groupId}`;
export const groupOfRoom = (room: string) => (room.startsWith('group-') ? room.slice(6) : null);
/** The identity of a user in every room: stable, so a ban sticks to the person. */
export const identityOf = (userId: string) => `user-${userId}`;

export async function getGroup(kv: Kv, id: string): Promise<Group | null> {
  const seed = SEED.find((g) => g.id === id);
  if (!seed) return null;
  const stored = await kv.get<Group>(`group:${id}`);
  if (stored) return stored;
  await kv.set(`group:${id}`, seed);
  return seed;
}

export async function allGroups(kv: Kv): Promise<Group[]> {
  const groups = await Promise.all(SEED.map((g) => getGroup(kv, g.id)));
  return groups.filter((g): g is Group => g !== null);
}

export const isMember = (group: Group, userId: string) => group.members.includes(userId);

export async function setMember(kv: Kv, group: Group, userId: string, member: boolean): Promise<Group> {
  const members = group.members.filter((m) => m !== userId);
  if (member) members.push(userId);
  const next = { ...group, members };
  await kv.set(`group:${group.id}`, next);
  return next;
}
