// The rules of the exam page that do not need a room: what counts as a
// proper screen share, what a candidate's tile should say, and the warning
// message's shape. Kept apart so the tests can check them.
import type { ParticipantState } from '@purpleume/react';

/** The topic of the proctor's warnings. */
export const WARNING_TOPIC = 'warning';
export const WARNING_MAX = 300;

/**
 * Why a screen share is not good enough for the exam, or null. Browsers say
 * what was picked in the track's settings: `monitor` (the entire screen),
 * `window` or `browser` (a tab). Browsers that do not say are accepted;
 * the proctor sees the share in any case.
 */
export function surfaceProblem(settings: { displaySurface?: string } | undefined): string | null {
  const surface = settings?.displaySurface;
  if (surface === 'window') return 'You shared a window. Share your entire screen.';
  if (surface === 'browser') return 'You shared a browser tab. Share your entire screen.';
  return null;
}

export interface CandidateStatus {
  camera: boolean;
  microphone: boolean;
  screen: boolean;
  /** Short words for the proctor's grid, empty when all three are on. */
  flags: string[];
}

/** What the proctor's tile says about one candidate. */
export function candidateStatus(p: Pick<ParticipantState, 'camera' | 'microphone' | 'screen'>): CandidateStatus {
  const camera = !!p.camera && !p.camera.muted;
  const microphone = !!p.microphone && !p.microphone.muted;
  const screen = !!p.screen && !p.screen.muted;
  const flags: string[] = [];
  if (!camera) flags.push('camera off');
  if (!microphone) flags.push('microphone off');
  if (!screen) flags.push('screen not shared');
  return { camera, microphone, screen, flags };
}

/** The payload of a warning. */
export function encodeWarning(text: string): string {
  return JSON.stringify({ text: text.slice(0, WARNING_MAX) });
}

/**
 * The text of a received warning, or null. Only the proctor may send them:
 * `from` is filled in by purpleUMe's servers, so check it (a message from
 * your server has no `from`, and counts too).
 */
export function decodeWarning(payload: string, from: { identity: string } | undefined): string | null {
  if (from && !from.identity.startsWith('proctor-')) return null;
  try {
    const text = (JSON.parse(payload) as { text?: unknown } | null)?.text;
    return typeof text === 'string' && text.trim() !== '' && text.length <= WARNING_MAX ? text : null;
  } catch {
    return null;
  }
}
