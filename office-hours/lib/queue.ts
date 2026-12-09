// The queue. It is the app's own state, not purpleUMe's,
// and a student gets a token only once the teacher has called them.
export type Entry = {
  id: string;
  name: string;
  question: string;
  joinedAt: number;
  status: 'waiting' | 'called';
  /** Set when the teacher calls the student: the room of this conversation. */
  room?: string;
  calledAt?: number;
};

/** A finished conversation, for the teacher's notes. */
export type Helped = { name: string; question: string; at: number; seconds: number };

export interface Store {
  add(entry: Entry): Promise<void>;
  get(id: string): Promise<Entry | null>;
  /** Place in line from 1, or 0 when the entry is not waiting. */
  position(id: string): Promise<number>;
  waiting(): Promise<Entry[]>;
  /** A student leaves the line. */
  remove(id: string): Promise<void>;
  /** Takes the first waiting student, marks them called for `room`, and makes them the current one. */
  callNext(room: string, now: number): Promise<Entry | null>;
  current(): Promise<Entry | null>;
  /** Ends the current conversation: forgets the entry and notes it in the list of helped students. */
  finishCurrent(now: number): Promise<Entry | null>;
  helped(): Promise<Helped[]>;
}

/** How long an entry is kept: a day of office hours. */
export const ENTRY_SECONDS = 12 * 3600;
/** The minutes each student gets; the teacher's page warns after them. */
export const SLOT_MINUTES = 10;

export function helpedFrom(entry: Entry, now: number): Helped {
  return { name: entry.name, question: entry.question, at: entry.calledAt ?? now, seconds: Math.round((now - (entry.calledAt ?? now)) / 1000) };
}
