// The arithmetic of the pre-call check. No SDK and no DOM: Precheck.tsx
// measures, and the tests call these with numbers.

export type Verdict = 'good' | 'fair' | 'poor';

/** One region as measured from this browser. */
export interface RegionResult {
  readonly id: string;
  readonly name: string;
  readonly rttMs?: number;
  readonly jitterMs?: number;
  /** Why it could not be measured (the error code). */
  readonly error?: string;
}

/**
 * How a round trip feels in a call. Under 150 ms with little jitter people do
 * not notice; up to 300 ms they start talking over each other; above that, or
 * with a very unsteady path, expect trouble.
 */
export function verdictFor(rttMs: number, jitterMs: number): Verdict {
  if (rttMs < 150 && jitterMs < 30) return 'good';
  if (rttMs < 300 && jitterMs < 80) return 'fair';
  return 'poor';
}

/** The region with the lowest round trip, or undefined when none answered. */
export function bestRegion(results: readonly RegionResult[]): RegionResult | undefined {
  let best: RegionResult | undefined;
  for (const r of results) if (r.rttMs !== undefined && (!best || r.rttMs < best.rttMs!)) best = r;
  return best;
}

/**
 * The loudness of one frame of microphone samples, 0 to 1: the RMS of the
 * time-domain bytes of an AnalyserNode (128 is silence).
 */
export function levelOf(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = (samples[i] - 128) / 128;
    sum += v * v;
  }
  return Math.min(1, Math.sqrt(sum / samples.length));
}

/** A level above this means the microphone hears something. */
export const HEARD = 0.02;

export interface CheckState {
  readonly camera: 'pending' | 'ok' | 'failed';
  readonly microphone: 'pending' | 'ok' | 'failed';
  /** The microphone has picked up sound at least once. */
  readonly heard: boolean;
  readonly network: Verdict | 'pending' | 'failed';
}

/** What to tell the person before they join; empty when everything is fine. */
export function warnings(s: CheckState): string[] {
  const out: string[] = [];
  if (s.camera === 'failed') out.push('The camera could not be started: the others will not see you.');
  if (s.microphone === 'failed') out.push('The microphone could not be started: the others will not hear you.');
  else if (s.microphone === 'ok' && !s.heard) out.push('The microphone has not picked up any sound yet. Say something to test it.');
  if (s.network === 'failed') out.push('purpleUMe could not be reached from this network.');
  else if (s.network === 'poor') out.push('The network is slow or unsteady: expect delays and lower video quality.');
  return out;
}
