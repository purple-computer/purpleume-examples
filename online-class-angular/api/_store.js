// Where classes, sessions, who may speak and rate-limit counters live. Two
// implementations: memory (one process: your computer, Render) and Upstash
// Redis (Vercel, where every request may run in a new instance).
import { randomUUID } from 'node:crypto';

/** @typedef {{ room: string }} ClassInfo A class the teacher started. The room name comes from the server. */
/**
 * Who is behind a session cookie.
 * @typedef {{ role: 'teacher', code: string, identity: string } | { role: 'student', code: string, identity: string, name: string }} Session
 */
/**
 * @typedef {object} Store
 * @property {(code: string, info: ClassInfo) => Promise<boolean>} createClass Saves a new class. False when the code is already taken.
 * @property {(code: string) => Promise<ClassInfo | null>} getClass
 * @property {(code: string) => Promise<void>} endClass Forgets the class, its students and who was allowed to speak.
 * @property {(id: string, session: Session) => Promise<void>} setSession
 * @property {(id: string) => Promise<Session | null>} getSession
 * @property {(id: string) => Promise<void>} deleteSession
 * @property {(code: string, identity: string) => Promise<void>} addStudent Remembers that a student identity belongs to the class.
 * @property {(code: string, identity: string) => Promise<boolean>} isStudent
 * @property {(code: string, identity: string, allowed: boolean) => Promise<void>} setAllowed Whether the student may publish their camera and microphone.
 * @property {(code: string, identity: string) => Promise<boolean>} isAllowed
 * @property {(key: string, limit: number, windowSeconds: number) => Promise<boolean>} hit Counts one request for `key` in a fixed window. False when over the limit.
 */

/** How long a class, its sessions and its list of speakers are kept. */
export const CLASS_SECONDS = 6 * 3600;

// Letters and digits that are hard to mix up when read aloud or copied.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A class code to give to students, like "K7MQ2D". */
export function newClassCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  // 32 letters: every byte maps to one of them with the same probability.
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/**
 * @param {unknown} s
 * @returns {s is string}
 */
export function isClassCode(s) {
  return typeof s === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(s);
}

export function newRoomName() {
  return `class-${randomUUID()}`;
}

/** A student's identity in the room. Everyone in the class can see it, so it is not the session cookie. */
export function newStudentIdentity() {
  return `s-${randomUUID()}`;
}

/** The teacher's identity. One teacher per class, and one room per class. */
export const TEACHER_IDENTITY = 'teacher';

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 * @implements {Store}
 */
export class MemoryStore {
  /** @type {Map<string, { value: ClassInfo, until: number }>} */
  #classes = new Map();
  /** @type {Map<string, { value: Session, until: number }>} */
  #sessions = new Map();
  /** @type {Map<string, Set<string>>} */
  #students = new Map();
  /** @type {Map<string, Set<string>>} */
  #allowed = new Map();
  /** @type {Map<string, { count: number, until: number }>} */
  #counters = new Map();
  #lastSweep = 0;
  #now;

  constructor(now = Date.now) {
    this.#now = now;
  }

  /** @param {string} code @param {ClassInfo} info */
  async createClass(code, info) {
    this.#sweep();
    if (this.#live(this.#classes.get(code))) return false;
    this.#classes.set(code, { value: info, until: this.#now() + CLASS_SECONDS * 1000 });
    this.#students.set(code, new Set());
    this.#allowed.set(code, new Set());
    return true;
  }

  /** @param {string} code */
  async getClass(code) {
    const entry = this.#classes.get(code);
    return entry && this.#live(entry) ? entry.value : null;
  }

  /** @param {string} code */
  async endClass(code) {
    this.#classes.delete(code);
    this.#students.delete(code);
    this.#allowed.delete(code);
  }

  /** @param {string} id @param {Session} session */
  async setSession(id, session) {
    this.#sweep();
    this.#sessions.set(id, { value: session, until: this.#now() + CLASS_SECONDS * 1000 });
  }

  /** @param {string} id */
  async getSession(id) {
    const entry = this.#sessions.get(id);
    return entry && this.#live(entry) ? entry.value : null;
  }

  /** @param {string} id */
  async deleteSession(id) {
    this.#sessions.delete(id);
  }

  /** @param {string} code @param {string} identity */
  async addStudent(code, identity) {
    this.#students.get(code)?.add(identity);
  }

  /** @param {string} code @param {string} identity */
  async isStudent(code, identity) {
    return (await this.getClass(code)) !== null && (this.#students.get(code)?.has(identity) ?? false);
  }

  /** @param {string} code @param {string} identity @param {boolean} allowed */
  async setAllowed(code, identity, allowed) {
    const set = this.#allowed.get(code);
    if (!set) return;
    if (allowed) set.add(identity);
    else set.delete(identity);
  }

  /** @param {string} code @param {string} identity */
  async isAllowed(code, identity) {
    return (await this.getClass(code)) !== null && (this.#allowed.get(code)?.has(identity) ?? false);
  }

  /** @param {string} key @param {number} limit @param {number} windowSeconds */
  async hit(key, limit, windowSeconds) {
    const now = this.#now();
    const c = this.#counters.get(key);
    if (!c || c.until <= now) {
      this.#counters.set(key, { count: 1, until: now + windowSeconds * 1000 });
      return true;
    }
    c.count++;
    return c.count <= limit;
  }

  /** @param {{ until: number } | undefined} entry */
  #live(entry) {
    return entry !== undefined && entry.until > this.#now();
  }

  /** Forgets what has expired, once a minute, so that memory does not grow. */
  #sweep() {
    const now = this.#now();
    if (now - this.#lastSweep < 60_000) return;
    this.#lastSweep = now;
    for (const [k, v] of this.#counters) if (v.until <= now) this.#counters.delete(k);
    for (const [k, v] of this.#sessions) if (v.until <= now) this.#sessions.delete(k);
    for (const [k, v] of this.#classes) if (v.until <= now) void this.endClass(k);
  }
}

// Redis keys, all under "oc:", all expiring after CLASS_SECONDS:
//   oc:c:<code>   the class (JSON)
//   oc:s:<id>     a session cookie's session (JSON)
//   oc:m:<code>   set: student identities of the class
//   oc:a:<code>   set: student identities allowed to speak
//   oc:h:<key>    a rate-limit counter (its own window)
const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
`;

/**
 * The store in Upstash Redis, shared by every instance of the application.
 * @implements {Store}
 */
export class RedisStore {
  #redis;

  /** @param {import('@upstash/redis').Redis} redis */
  constructor(redis) {
    this.#redis = redis;
  }

  /** @param {string} code @param {ClassInfo} info */
  async createClass(code, info) {
    const ok = await this.#redis.set(`oc:c:${code}`, info, { nx: true, ex: CLASS_SECONDS });
    if (ok === null) return false;
    // A code used before keeps nothing of the old class.
    await this.#redis.del(`oc:m:${code}`, `oc:a:${code}`);
    return true;
  }

  /** @param {string} code */
  async getClass(code) {
    return /** @type {ClassInfo | null} */ (await this.#redis.get(`oc:c:${code}`));
  }

  /** @param {string} code */
  async endClass(code) {
    await this.#redis.del(`oc:c:${code}`, `oc:m:${code}`, `oc:a:${code}`);
  }

  /** @param {string} id @param {Session} session */
  async setSession(id, session) {
    await this.#redis.set(`oc:s:${id}`, session, { ex: CLASS_SECONDS });
  }

  /** @param {string} id */
  async getSession(id) {
    return /** @type {Session | null} */ (await this.#redis.get(`oc:s:${id}`));
  }

  /** @param {string} id */
  async deleteSession(id) {
    await this.#redis.del(`oc:s:${id}`);
  }

  /** @param {string} code @param {string} identity */
  async addStudent(code, identity) {
    await this.#redis.sadd(`oc:m:${code}`, identity);
    await this.#redis.expire(`oc:m:${code}`, CLASS_SECONDS);
  }

  /** @param {string} code @param {string} identity */
  async isStudent(code, identity) {
    return (await this.#redis.sismember(`oc:m:${code}`, identity)) === 1;
  }

  /** @param {string} code @param {string} identity @param {boolean} allowed */
  async setAllowed(code, identity, allowed) {
    if (allowed) {
      await this.#redis.sadd(`oc:a:${code}`, identity);
      await this.#redis.expire(`oc:a:${code}`, CLASS_SECONDS);
    } else {
      await this.#redis.srem(`oc:a:${code}`, identity);
    }
  }

  /** @param {string} code @param {string} identity */
  async isAllowed(code, identity) {
    return (await this.#redis.sismember(`oc:a:${code}`, identity)) === 1;
  }

  /** @param {string} key @param {number} limit @param {number} windowSeconds */
  async hit(key, limit, windowSeconds) {
    const n = /** @type {number} */ (await this.#redis.eval(HIT, [`oc:h:${key}`], [String(windowSeconds)]));
    return n <= limit;
  }
}
