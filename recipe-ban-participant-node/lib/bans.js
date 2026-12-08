// Your own list of bans: who may not get a token, for which room ('*' for
// every room), until when and why. purpleUMe's ban (remove with ban: true)
// keeps the identity out of one room only until the tokens issued for it
// expire; this list is what keeps them out longer, and in other rooms.
//
// Kept in Upstash Redis when it is configured (one hash, "bans"), in memory
// otherwise. Memory is for one process on your computer: on Vercel each
// request can run in another instance, so Redis is required there.
import { ConfigError } from './http.js';

export const ALL_ROOMS = '*';
const field = (room, identity) => `${room}|${identity}`;

class MemoryBans {
  #bans = new Map();
  async put(room, identity, ban) { this.#bans.set(field(room, identity), JSON.stringify(ban)); }
  async delete(room, identity) { this.#bans.delete(field(room, identity)); }
  async getMany(fields) { return fields.map((f) => this.#bans.get(f) ?? null); }
  async all() { return [...this.#bans.entries()]; }
  async deleteFields(fields) { for (const f of fields) this.#bans.delete(f); }
}

// Upstash's REST API: one command per request, as a JSON array.
class RedisBans {
  constructor(url, token) { this.url = url; this.token = token; }
  async #cmd(...args) {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(`Redis: ${body.error ?? res.status}`);
    return body.result;
  }
  async put(room, identity, ban) { await this.#cmd('HSET', 'bans', field(room, identity), JSON.stringify(ban)); }
  async delete(room, identity) { await this.#cmd('HDEL', 'bans', field(room, identity)); }
  async getMany(fields) { return this.#cmd('HMGET', 'bans', ...fields); }
  async all() {
    const flat = (await this.#cmd('HGETALL', 'bans')) ?? [];
    const out = [];
    for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
    return out;
  }
  async deleteFields(fields) { if (fields.length) await this.#cmd('HDEL', 'bans', ...fields); }
}

const g = globalThis;
export function banStore() {
  if (g.banRecipeStore) return g.banRecipeStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) return (g.banRecipeStore = new RedisBans(url, token));
  if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard)');
  return (g.banRecipeStore = new MemoryBans());
}

const live = (json, now) => {
  const ban = json ? JSON.parse(json) : null;
  return ban && ban.until > now ? ban : null;
};

/** The ban that keeps this identity out of this room now, or null. */
export async function activeBan(room, identity, now = Date.now()) {
  const [inRoom, everywhere] = await banStore().getMany([field(room, identity), field(ALL_ROOMS, identity)]);
  return live(inRoom, now) ?? live(everywhere, now);
}

/** Bans for this room and for every room, without the expired ones (which are deleted). */
export async function listBans(room, now = Date.now()) {
  const out = [];
  const expired = [];
  for (const [f, json] of await banStore().all()) {
    const ban = live(json, now);
    if (!ban) { expired.push(f); continue; }
    const [r, identity] = f.split('|');
    if (r === room || r === ALL_ROOMS) out.push({ room: r, identity, ...ban });
  }
  await banStore().deleteFields(expired);
  return out.sort((a, b) => b.at - a.at);
}

export const addBan = (room, identity, ban) => banStore().put(room, identity, ban);
export const liftBan = (room, identity) => banStore().delete(room, identity);
