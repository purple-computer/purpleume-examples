import type { Redis } from '@upstash/redis';

import { MAX_ROOMS, ROOM_SECONDS } from './store.ts';
import type { AudioRoom, Person, Role, Store } from './store.ts';

// Keys, all under "ar:":
//   ar:rooms        sorted set of room ids, scored by creation time
//   ar:room:<id>    the room (JSON), expires after ROOM_SECONDS
//   ar:role:<id>    hash: identity -> speaker | listener
//   ar:out:<id>     set: identities the host removed
//   ar:who:<id>     hash: identity -> person (JSON), for the rooms list
//   ar:hit:<key>    a rate-limit counter

/** The store in Upstash Redis: for Vercel, and for more than one container. */
export class RedisStore implements Store {
  constructor(private redis: Redis) {}

  async createRoom(room: AudioRoom): Promise<void> {
    await this.redis.set(`ar:room:${room.id}`, JSON.stringify(room), { ex: ROOM_SECONDS });
    await this.redis.zadd('ar:rooms', { score: room.createdAt, member: room.id });
    await this.redis.zremrangebyrank('ar:rooms', 0, -(MAX_ROOMS + 1));
  }

  async getRoom(id: string): Promise<AudioRoom | null> {
    const value = await this.redis.get<AudioRoom | string>(`ar:room:${id}`);
    if (!value) return null;
    return typeof value === 'string' ? (JSON.parse(value) as AudioRoom) : value;
  }

  async listRooms(): Promise<AudioRoom[]> {
    const ids = await this.redis.zrange<string[]>('ar:rooms', 0, -1, { rev: true });
    const rooms: AudioRoom[] = [];
    for (const id of ids) {
      const room = await this.getRoom(id);
      if (room) rooms.push(room);
      else await this.redis.zrem('ar:rooms', id);
    }
    return rooms;
  }

  async deleteRoom(id: string): Promise<void> {
    await this.redis.del(`ar:room:${id}`, `ar:role:${id}`, `ar:out:${id}`, `ar:who:${id}`);
    await this.redis.zrem('ar:rooms', id);
  }

  async role(room: AudioRoom, identity: string): Promise<Role | 'removed'> {
    if (await this.redis.sismember(`ar:out:${room.id}`, identity)) return 'removed';
    if (identity === room.host) return 'host';
    const role = await this.redis.hget<string>(`ar:role:${room.id}`, identity);
    return role === 'speaker' ? 'speaker' : 'listener';
  }

  async setRole(roomId: string, identity: string, role: 'speaker' | 'listener'): Promise<void> {
    await this.redis.hset(`ar:role:${roomId}`, { [identity]: role });
    await this.redis.expire(`ar:role:${roomId}`, ROOM_SECONDS);
    const person = await this.person(roomId, identity);
    if (person) await this.seen(roomId, { ...person, role });
  }

  async markRemoved(roomId: string, identity: string): Promise<void> {
    await this.redis.sadd(`ar:out:${roomId}`, identity);
    await this.redis.expire(`ar:out:${roomId}`, ROOM_SECONDS);
    await this.redis.hdel(`ar:who:${roomId}`, identity);
  }

  async seen(roomId: string, person: Person): Promise<void> {
    await this.redis.hset(`ar:who:${roomId}`, { [person.identity]: JSON.stringify(person) });
    await this.redis.expire(`ar:who:${roomId}`, ROOM_SECONDS);
  }

  async speakers(room: AudioRoom): Promise<Person[]> {
    const all = (await this.redis.hgetall<Record<string, Person | string>>(`ar:who:${room.id}`)) ?? {};
    const people = Object.values(all)
      .map((p) => (typeof p === 'string' ? (JSON.parse(p) as Person) : p))
      .filter((p) => p.role !== 'listener');
    if (!people.some((p) => p.identity === room.host)) people.unshift({ identity: room.host, name: room.hostName, role: 'host' });
    return people.sort((a, b) => (a.role === 'host' ? -1 : b.role === 'host' ? 1 : 0));
  }

  async hit(key: string, max: number, windowSeconds: number): Promise<boolean> {
    const count = await this.redis.incr(`ar:hit:${key}`);
    if (count === 1) await this.redis.expire(`ar:hit:${key}`, windowSeconds);
    return count <= max;
  }

  private async person(roomId: string, identity: string): Promise<Person | null> {
    const value = await this.redis.hget<Person | string>(`ar:who:${roomId}`, identity);
    if (!value) return null;
    return typeof value === 'string' ? (JSON.parse(value) as Person) : value;
  }
}
