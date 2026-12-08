import { useEffect, useState } from 'react';
import type { ConnectionQuality } from '@purpleume/rtc';

/** The topic the pages tell each other their quality on. */
export const QUALITY_TOPIC = 'quality';
/** Every page sends its quality again this often, so late joiners and missed messages catch up. */
export const HEARTBEAT_MS = 15_000;
const QUALITIES: readonly ConnectionQuality[] = ['excellent', 'good', 'poor', 'lost'];

/** What to put on a tile. Nothing while the connection is fine, so a healthy call stays clean. */
export function badgeText(quality: ConnectionQuality | undefined): string | null {
  switch (quality) {
    case 'poor':
      return 'Poor connection';
    case 'lost':
      return 'Connection lost';
    default:
      return null; // excellent, good, or not reported yet
  }
}

export const isBad = (q: ConnectionQuality | undefined) => q === 'poor' || q === 'lost';

/** The message a page sends about its own connection. */
export function reportPayload(quality: ConnectionQuality): string {
  return JSON.stringify({ quality });
}

/** The quality in a report, or null when the payload is not one. */
export function parseReport(payload: string): ConnectionQuality | null {
  try {
    const q = (JSON.parse(payload) as { quality?: unknown }).quality;
    return QUALITIES.includes(q as ConnectionQuality) ? (q as ConnectionQuality) : null;
  } catch {
    return null;
  }
}

/** The last quality each remote participant reported, by identity. */
export type Reports = Readonly<Record<string, ConnectionQuality>>;
export type ReportAction = { type: 'report'; identity: string; quality: ConnectionQuality } | { type: 'left'; identity: string };

export function reportsReducer(state: Reports, action: ReportAction): Reports {
  if (action.type === 'left') {
    if (!(action.identity in state)) return state;
    const { [action.identity]: _gone, ...rest } = state;
    return rest;
  }
  // The same value again (a heartbeat) keeps the same object: nothing redraws.
  if (state[action.identity] === action.quality) return state;
  return { ...state, [action.identity]: action.quality };
}

/** True once `bad` has stayed true for `ms` milliseconds; false again as soon as it is not. */
export function useLasting(bad: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!bad) {
      setLasting(false);
      return undefined;
    }
    const t = setTimeout(() => setLasting(true), ms);
    return () => clearTimeout(t);
  }, [bad, ms]);
  return bad && lasting;
}

/** One line of the change log. */
export interface LogEntry {
  at: number;
  text: string;
}
export const LOG_KEEP = 50;

/** Appends a line and keeps the newest LOG_KEEP. */
export function logReducer(log: readonly LogEntry[], entry: LogEntry): readonly LogEntry[] {
  return [...log, entry].slice(-LOG_KEEP);
}
