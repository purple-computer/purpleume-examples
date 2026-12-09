// The kiosk's decisions as plain functions, so they are tested without a
// browser (test/kiosk-rules.test.ts).

import type { KioskSettings, Ring } from './api';

/** How often the tablet asks the server for a ringing call. */
export const POLL_MS = 3000;
/** With auto-answer on, the call starts after this countdown. */
export const AUTO_ANSWER_SECONDS = 10;

export type Screen = { kind: 'setup' } | { kind: 'idle' } | { kind: 'ringing'; ring: Ring; since: number } | { kind: 'call'; callId: string; callerName: string };

/** What a poll's answer does to the screen. A call keeps its screen; a ring that stops goes back to idle. */
export function afterPoll(screen: Screen, ring: Ring | null, now: number): Screen {
  if (screen.kind === 'setup' || screen.kind === 'call') return screen;
  if (!ring) return { kind: 'idle' };
  if (screen.kind === 'ringing' && screen.ring.callId === ring.callId) return { ...screen, ring };
  return { kind: 'ringing', ring, since: now };
}

/** Seconds left before auto-answer, or null when it is off. */
export function autoAnswerLeft(settings: Pick<KioskSettings, 'autoAnswer'>, since: number, now: number): number | null {
  if (!settings.autoAnswer) return null;
  return Math.max(0, AUTO_ANSWER_SECONDS - Math.floor((now - since) / 1000));
}

/**
 * Whether the call is over for the kiosk: the caller was in the room and is
 * not any more. Before the caller shows up (a reconnect, a slow join) it waits.
 */
export function callerGone(remoteCount: number, callerWasHere: boolean): boolean {
  return callerWasHere && remoteCount === 0;
}

const KEY = 'family-kiosk';

/** The settings typed in at setup, or null. Local storage of the tablet only. */
export function loadSettings(storage: Pick<Storage, 'getItem'>): KioskSettings | null {
  try {
    const s = JSON.parse(storage.getItem(KEY) ?? 'null');
    return s && typeof s.secret === 'string' && typeof s.name === 'string' ? { secret: s.secret, name: s.name, autoAnswer: s.autoAnswer === true } : null;
  } catch {
    return null;
  }
}

export function saveSettings(storage: Pick<Storage, 'setItem'>, settings: KioskSettings): void {
  storage.setItem(KEY, JSON.stringify(settings));
}

/** "Ana is calling" or the first letter for the big circle. */
export function initial(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? '?';
}
