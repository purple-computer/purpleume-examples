// The parts of the lesson page that are plain functions: what the microphone
// is asked for, what the round trip means for a lesson, and who goes where on
// the screen. Used by the browser pages and by the tests.
import type { MicrophoneOptions } from '@purpleume/rtc';

/** The identity of the phone on the teacher's hands; the student's page looks for it. */
export const HANDS_IDENTITY = 'teacher-hands';

export const MUSIC_MODE_KEY = 'music-lessons:music-mode';
export const MIC_KEY = 'music-lessons:microphone';

/**
 * The microphone options for a lesson. Music mode turns off the voice
 * processing of the browser: echo cancellation and noise suppression treat a
 * held note as noise and cut it, and automatic gain pumps the level up in
 * quiet passages and down in loud ones. Without echo cancellation the
 * speakers come back through the microphone, so Music mode is for headphones.
 */
export function captureOptions(musicMode: boolean, deviceId?: string): MicrophoneOptions {
  const processing = !musicMode;
  return {
    ...(deviceId ? { deviceId } : {}),
    echoCancellation: processing,
    noiseSuppression: processing,
    autoGainControl: processing,
  };
}

/** What the browser actually applied: some browsers or devices keep a setting on. */
export function appliedProcessing(settings: MediaTrackSettings): string {
  const on = (v: unknown) => (v === undefined ? 'not reported' : v ? 'on' : 'off');
  return `echo cancellation ${on(settings.echoCancellation)}, noise suppression ${on(settings.noiseSuppression)}, automatic gain ${on(settings.autoGainControl)}`;
}

/** Advice from the measured round trip, for a lesson where people take turns. */
export function rttAdvice(rttMs: number): { level: 'good' | 'fair' | 'poor'; text: string } {
  if (rttMs <= 80) return { level: 'good', text: 'Good for a lesson. Playing together in time is still not possible over a call: take turns.' };
  if (rttMs <= 200) return { level: 'fair', text: 'Fine for taking turns. Expect a short pause before the other side reacts.' };
  return { level: 'poor', text: 'Long delay: try a wired connection or another network before the lesson.' };
}

/** The stats line of the lesson page. */
export function statsLine(s: { rttMs: number | null; packetLoss: number | null; bitrateUp: number; bitrateDown: number }): string {
  const kbps = (bps: number) => `${Math.round(bps / 1000)} kbps`;
  const rtt = s.rttMs === null ? '-' : `${Math.round(s.rttMs)} ms`;
  const loss = s.packetLoss === null ? '-' : `${(s.packetLoss * 100).toFixed(1)}%`;
  return `round trip ${rtt}, packet loss ${loss}, sending ${kbps(s.bitrateUp)}, receiving ${kbps(s.bitrateDown)}`;
}

/**
 * Who is shown large and who small. The student sees the teacher's hands
 * large and the face small, or the other way round after a swap. The teacher
 * sees the student large, and their own face and hands small.
 */
export function layout<P extends { identity: string; isLocal: boolean }>(
  role: 'teacher' | 'student',
  people: readonly P[],
  handsIdentity: string,
  swapped = false,
): { large: P | undefined; small: P[] } {
  const hands = people.find((p) => p.identity === handsIdentity);
  if (role === 'student') {
    const face = people.find((p) => p.identity === 'teacher');
    const self = people.find((p) => p.isLocal);
    const [large, other] = swapped || !hands ? [face, hands] : [hands, face];
    return { large, small: [other, self].filter((p): p is P => Boolean(p) && p !== large) };
  }
  const student = people.find((p) => p.identity === 'student');
  return { large: student, small: people.filter((p) => p !== student) };
}
