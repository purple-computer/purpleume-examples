// The interpreter behind a request: their cookie, and their profile in the store.
import { interpreterById, PAIRS, type Interpreter, type Pair } from './calls';
import { person } from './interpreter-session';
import type { Kv } from './kv';

/** The signed-in interpreter, and a note that their console is open. */
export async function currentInterpreter(store: Kv, request: Request): Promise<Interpreter | null> {
  const who = person(request);
  if (!who) return null;
  const profile = await interpreterById(store, who.id);
  if (!profile) return null;
  const seen = { ...profile, seen: Date.now() };
  await store.set(`interpreter:${who.id}`, seen);
  return seen;
}

export function parsePairs(value: unknown): Pair[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  return value.every((p) => PAIRS.includes(p as Pair)) ? [...new Set(value as Pair[])] : null;
}
