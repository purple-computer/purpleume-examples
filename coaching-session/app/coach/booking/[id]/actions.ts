'use server';

import { notesError } from '@/lib/rules';
import type { NotesPatch } from '@/lib/rules';
import { ConfigError, isCoach, store } from '@/lib/server';

export type SaveResult = { ok: true; savedAt: number } | { ok: false; error: string };

/**
 * Saves the coach's notes for one booking as they type. A Server Action is a
 * public endpoint like any route, so it checks the coach's cookie itself.
 */
export async function saveNotes(bookingId: string, patch: NotesPatch): Promise<SaveResult> {
  try {
    if (!(await isCoach())) return { ok: false, error: 'Sign in as the coach again.' };
    if (typeof bookingId !== 'string' || !(await store().booking(bookingId))) return { ok: false, error: 'No such booking.' };
    const error = notesError(patch);
    if (error) return { ok: false, error };
    const now = Date.now();
    const clean: { private?: string; summary?: string } = {};
    if (typeof patch.private === 'string') clean.private = patch.private;
    if (typeof patch.summary === 'string') clean.summary = patch.summary;
    await store().saveNotes(bookingId, clean, now);
    return { ok: true, savedAt: now };
  } catch (err) {
    if (err instanceof ConfigError) return { ok: false, error: err.message };
    throw err;
  }
}
