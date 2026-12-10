// The call's stats, summarised on the device: format the last sample for the
// panel, and fold every sample into one compact record for the backend.
// `RoomStats` comes from `room.getStats()`: rttMs and packetLoss are null
// until measured, bitrates are bits per second.

export interface Sample {
  rttMs: number | null;
  packetLoss: number | null;
  bitrateUp: number;
  bitrateDown: number;
  connectionType: 'udp' | 'tcp' | 'relay' | null;
  timestamp: number;
}

/** What the panel shows for one sample. A dash until measured. */
export function formatSample(s: Sample | undefined): { rtt: string; loss: string; up: string; down: string; path: string; warn: boolean } {
  if (!s) return { rtt: '-', loss: '-', up: '-', down: '-', path: '-', warn: false };
  return {
    rtt: s.rttMs === null ? '-' : `${Math.round(s.rttMs)} ms`,
    loss: s.packetLoss === null ? '-' : `${(s.packetLoss * 100).toFixed(1)} %`,
    up: kbps(s.bitrateUp),
    down: kbps(s.bitrateDown),
    path: s.connectionType ?? '-',
    // The thresholds where people start to notice.
    warn: (s.rttMs ?? 0) > 300 || (s.packetLoss ?? 0) > 0.03,
  };
}

const kbps = (bps: number) => (bps >= 1_000_000 ? `${(bps / 1_000_000).toFixed(1)} Mbps` : `${Math.round(bps / 1000)} kbps`);

/** The record sent to the backend when the call ends: one row per call. */
export interface CallRecord {
  durationS: number;
  samples: number;
  rttMs: { avg: number | null; max: number | null };
  loss: { avg: number | null; max: number | null };
  kbpsUp: { avg: number | null };
  kbpsDown: { avg: number | null };
  /** How many samples went over each path. */
  path: Partial<Record<'udp' | 'tcp' | 'relay', number>>;
}

/** Folds samples as they come, in constant memory however long the call. */
export class CallSummary {
  private n = 0;
  private first: number | undefined;
  private last: number | undefined;
  private rtt = { sum: 0, n: 0, max: 0 };
  private loss = { sum: 0, n: 0, max: 0 };
  private up = 0;
  private down = 0;
  private path: CallRecord['path'] = {};

  add(s: Sample): void {
    this.n += 1;
    this.first ??= s.timestamp;
    this.last = s.timestamp;
    if (s.rttMs !== null) {
      this.rtt.sum += s.rttMs;
      this.rtt.n += 1;
      this.rtt.max = Math.max(this.rtt.max, s.rttMs);
    }
    if (s.packetLoss !== null) {
      this.loss.sum += s.packetLoss;
      this.loss.n += 1;
      this.loss.max = Math.max(this.loss.max, s.packetLoss);
    }
    this.up += s.bitrateUp;
    this.down += s.bitrateDown;
    if (s.connectionType) this.path[s.connectionType] = (this.path[s.connectionType] ?? 0) + 1;
  }

  get samples(): number {
    return this.n;
  }

  record(): CallRecord {
    const avg = (sum: number, n: number) => (n === 0 ? null : round(sum / n));
    return {
      durationS: this.first === undefined || this.last === undefined ? 0 : Math.round((this.last - this.first) / 1000),
      samples: this.n,
      rttMs: { avg: avg(this.rtt.sum, this.rtt.n), max: this.rtt.n ? round(this.rtt.max) : null },
      loss: { avg: this.loss.n ? round4(this.loss.sum / this.loss.n) : null, max: this.loss.n ? round4(this.loss.max) : null },
      kbpsUp: { avg: avg(this.up / 1000, this.n) },
      kbpsDown: { avg: avg(this.down / 1000, this.n) },
      path: { ...this.path },
    };
  }
}

const round = (v: number) => Math.round(v * 10) / 10;
const round4 = (v: number) => Math.round(v * 10_000) / 10_000;
