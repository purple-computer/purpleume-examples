// What the application keeps about its audio rooms. purpleUMe keeps none of
// this: a purpleUMe room starts when the host joins with a token for its name
// and ends when the last person leaves (or the host ends it).

export type Role = 'host' | 'speaker' | 'listener';

/** An audio room as the application lists it. `id` is also the purpleUMe room name. */
export interface AudioRoom {
  id: string;
  topic: string;
  /** Identity of the host, who opened the room. */
  host: string;
  hostName: string;
  createdAt: number;
}

/** Someone who asked for a token in a room: their role and name. */
export interface Person {
  identity: string;
  name: string;
  role: Role;
}

export interface Store {
  /** Keeps a new room. */
  createRoom(room: AudioRoom): Promise<void>;
  getRoom(id: string): Promise<AudioRoom | null>;
  /** Open rooms, newest first. */
  listRooms(): Promise<AudioRoom[]>;
  /** The room and its people go away (the host ended it). */
  deleteRoom(id: string): Promise<void>;

  /** The role someone has in a room: "removed" when the host took them out. */
  role(room: AudioRoom, identity: string): Promise<Role | 'removed'>;
  /** Records a promotion (speaker) or a move back to the audience (listener). */
  setRole(roomId: string, identity: string, role: 'speaker' | 'listener'): Promise<void>;
  /** Records that the host removed this person: no more tokens for this room. */
  markRemoved(roomId: string, identity: string): Promise<void>;
  /** Remembers the name someone joined with, for the rooms list. */
  seen(roomId: string, person: Person): Promise<void>;
  /** The host and the speakers, for the rooms list. */
  speakers(room: AudioRoom): Promise<Person[]>;

  /** Counts one request; false once `max` requests were made in the window. */
  hit(key: string, max: number, windowSeconds: number): Promise<boolean>;
}

/** How long a room is kept after it was opened. */
export const ROOM_SECONDS = 12 * 3600;
/** How many rooms the list keeps. */
export const MAX_ROOMS = 50;

/**
 * The room name for a new room: the topic in lower case letters, digits and
 * dashes, then a random part. Readable in the dashboard, and never the same
 * twice.
 */
export function newRoomId(topic: string): string {
  const slug = topic
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  const random = crypto.randomUUID().replaceAll('-', '').slice(0, 10);
  return `${slug || 'room'}-${random}`;
}

/** A room id this application could have made. */
export function isRoomId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{1,40}-[0-9a-f]{10}$/.test(value);
}
