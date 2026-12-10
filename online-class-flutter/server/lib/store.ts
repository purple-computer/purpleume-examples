// Where classes, sessions, raised hands, who may speak and rate-limit
// counters live. Two
// implementations: memory (one process: `npm run dev`, `npm start`) and
// Upstash Redis (Vercel, where every request may run in a new instance).

/** A class the teacher started. The room name comes from the server. */
export type ClassInfo = { room: string };

/** Who is behind a session id (the app sends it as `Authorization: Bearer <id>`). */
export type Session =
  | { role: 'teacher'; code: string; identity: string }
  | { role: 'student'; code: string; identity: string; name: string };

export interface Store {
  /** Saves a new class. False when the code is already taken. */
  createClass(code: string, info: ClassInfo): Promise<boolean>;
  getClass(code: string): Promise<ClassInfo | null>;
  /** Forgets the class, its students and who was allowed to speak. */
  endClass(code: string): Promise<void>;

  setSession(id: string, session: Session): Promise<void>;
  getSession(id: string): Promise<Session | null>;
  deleteSession(id: string): Promise<void>;

  /** Remembers that a student identity belongs to the class. */
  addStudent(code: string, identity: string): Promise<void>;
  isStudent(code: string, identity: string): Promise<boolean>;

  /**
   * Raises or lowers a student's hand. The Flutter SDK sends no room
   * messages, so hands travel through the server: the teacher's app reads
   * them with `hands`.
   */
  setHand(code: string, identity: string, raised: boolean): Promise<void>;
  /** The student identities with a hand up. */
  hands(code: string): Promise<string[]>;

  /** Whether the student may publish their camera and microphone. */
  setAllowed(code: string, identity: string, allowed: boolean): Promise<void>;
  isAllowed(code: string, identity: string): Promise<boolean>;

  /**
   * Counts one request for `key` in a fixed window. False when the request is
   * over the limit.
   */
  hit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}

/** How long a class, its sessions and its list of speakers are kept. */
export const CLASS_SECONDS = 6 * 3600;

// Letters and digits that are hard to mix up when read aloud or copied.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A class code to give to students, like "K7MQ2D". */
export function newClassCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  // 32 letters: every byte maps to one of them with the same probability.
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export function isClassCode(s: unknown): s is string {
  return typeof s === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(s);
}

export function newRoomName(): string {
  return `class-${crypto.randomUUID()}`;
}

/**
 * A student's identity in the room. Everyone in the class can see it, so it is
 * not the same value as the session id.
 */
export function newStudentIdentity(): string {
  return `s-${crypto.randomUUID()}`;
}

/** The teacher's identity. One teacher per class, and one room per class. */
export const TEACHER_IDENTITY = 'teacher';
