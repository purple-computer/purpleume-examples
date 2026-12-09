import { MAX_ROOMS, ROOM_SECONDS } from './store.ts';
import type { AudioRoom, Person, Role, Store } from './store.ts';

/** The store in the memory of one server process: for your computer and one container. */
export class MemoryStore implements Store {
  private rooms = new Map<string, AudioRoom>();
  private people = new Map<string, Map<string, Person>>();
  private roles = new Map<string, Map<string, 'speaker' | 'listener'>>();
  private removed = new Map<string, Set<string>>();
  private hits = new Map<string, { count: number; until: number }>();

  constructor(private now: () => number = Date.now) {}

  async createRoom(room: AudioRoom): Promise<void> {
    this.rooms.set(room.id, room);
    // The oldest go when there are too many.
    for (const id of [...this.rooms.keys()].slice(0, Math.max(0, this.rooms.size - MAX_ROOMS))) await this.deleteRoom(id);
  }

  async getRoom(id: string): Promise<AudioRoom | null> {
    const room = this.rooms.get(id);
    if (!room) return null;
    if (this.now() - room.createdAt > ROOM_SECONDS * 1000) {
      await this.deleteRoom(id);
      return null;
    }
    return room;
  }

  async listRooms(): Promise<AudioRoom[]> {
    const rooms: AudioRoom[] = [];
    for (const id of this.rooms.keys()) {
      const room = await this.getRoom(id);
      if (room) rooms.push(room);
    }
    return rooms.sort((a, b) => b.createdAt - a.createdAt);
  }

  async deleteRoom(id: string): Promise<void> {
    this.rooms.delete(id);
    this.people.delete(id);
    this.roles.delete(id);
    this.removed.delete(id);
  }

  async role(room: AudioRoom, identity: string): Promise<Role | 'removed'> {
    if (this.removed.get(room.id)?.has(identity)) return 'removed';
    if (identity === room.host) return 'host';
    return this.roles.get(room.id)?.get(identity) ?? 'listener';
  }

  async setRole(roomId: string, identity: string, role: 'speaker' | 'listener'): Promise<void> {
    let roles = this.roles.get(roomId);
    if (!roles) this.roles.set(roomId, (roles = new Map()));
    roles.set(identity, role);
    const person = this.people.get(roomId)?.get(identity);
    if (person) person.role = role;
  }

  async markRemoved(roomId: string, identity: string): Promise<void> {
    let removed = this.removed.get(roomId);
    if (!removed) this.removed.set(roomId, (removed = new Set()));
    removed.add(identity);
    this.people.get(roomId)?.delete(identity);
  }

  async seen(roomId: string, person: Person): Promise<void> {
    let people = this.people.get(roomId);
    if (!people) this.people.set(roomId, (people = new Map()));
    people.set(person.identity, { ...person });
  }

  async speakers(room: AudioRoom): Promise<Person[]> {
    const people = [...(this.people.get(room.id)?.values() ?? [])].filter((p) => p.role !== 'listener');
    if (!people.some((p) => p.identity === room.host)) people.unshift({ identity: room.host, name: room.hostName, role: 'host' });
    return people.sort((a, b) => (a.role === 'host' ? -1 : b.role === 'host' ? 1 : 0));
  }

  async hit(key: string, max: number, windowSeconds: number): Promise<boolean> {
    const now = this.now();
    const entry = this.hits.get(key);
    if (!entry || entry.until <= now) {
      this.hits.set(key, { count: 1, until: now + windowSeconds * 1000 });
      return true;
    }
    entry.count++;
    return entry.count <= max;
  }
}
