// Classes, sessions and who may speak, in this process's memory. Lost on
// restart and not shared between processes: run one instance (see the README).
import { randomInt, randomUUID } from 'node:crypto';

/** How long a class and its sessions are kept. */
export const CLASS_SECONDS = 6 * 3600;
/** The teacher's identity. One teacher per class, and one room per class. */
export const TEACHER_IDENTITY = 'teacher';
/** Longest display name a student can give, in characters. */
export const MAX_NAME_LENGTH = 40;

// Letters and digits that are hard to mix up when read aloud or copied.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A class code to give to students, like "K7MQ2D". */
export function newClassCode() {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

export function isClassCode(s) {
  return typeof s === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(s);
}

/**
 * A student's display name as the class will see it: control characters
 * removed, spaces collapsed, at most MAX_NAME_LENGTH characters. Empty when
 * nothing usable is left. Pages show it as text, never as HTML.
 */
export function cleanName(input) {
  if (typeof input !== 'string') return '';
  const text = input
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...text].slice(0, MAX_NAME_LENGTH).join('').trim();
}

/**
 * Classes: code -> { room, students, allowed, until }.
 * Sessions: random cookie value -> { role, code, identity, name?, until }.
 */
export class Classes {
  #classes = new Map();
  #sessions = new Map();

  constructor(now = Date.now) {
    this.now = now;
  }

  /** Starts a class with a new code and room name. Returns the code. */
  create() {
    this.sweep();
    for (;;) {
      const code = newClassCode();
      if (this.get(code)) continue;
      this.#classes.set(code, {
        room: `class-${randomUUID()}`,
        students: new Set(),
        allowed: new Set(),
        until: this.now() + CLASS_SECONDS * 1000,
      });
      return code;
    }
  }

  /** The class, or null when there is none with this code (or it has ended). */
  get(code) {
    const c = this.#classes.get(code);
    if (!c) return null;
    if (c.until <= this.now()) {
      this.#classes.delete(code);
      return null;
    }
    return c;
  }

  /** Forgets the class, its students and who was allowed to speak. */
  end(code) {
    this.#classes.delete(code);
  }

  /** Adds a student with a new identity. Others in the class see the identity, so it is not the cookie. */
  addStudent(code) {
    const identity = `s-${randomUUID()}`;
    this.get(code)?.students.add(identity);
    return identity;
  }

  isStudent(code, identity) {
    return this.get(code)?.students.has(identity) ?? false;
  }

  setAllowed(code, identity, allowed) {
    const c = this.get(code);
    if (!c) return;
    if (allowed) c.allowed.add(identity);
    else c.allowed.delete(identity);
  }

  isAllowed(code, identity) {
    return this.get(code)?.allowed.has(identity) ?? false;
  }

  /** Starts a session and returns its id, the value of the cookie. */
  startSession(session) {
    const id = randomUUID();
    this.#sessions.set(id, { ...session, until: this.now() + CLASS_SECONDS * 1000 });
    return id;
  }

  session(id) {
    const s = typeof id === 'string' ? this.#sessions.get(id) : undefined;
    if (!s) return null;
    if (s.until <= this.now()) {
      this.#sessions.delete(id);
      return null;
    }
    return s;
  }

  endSession(id) {
    this.#sessions.delete(id);
  }

  /** Forgets what has expired, so that memory does not grow. */
  sweep() {
    const now = this.now();
    for (const [k, v] of this.#classes) if (v.until <= now) this.#classes.delete(k);
    for (const [k, v] of this.#sessions) if (v.until <= now) this.#sessions.delete(k);
  }
}
