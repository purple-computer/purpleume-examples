// The Go recorder (recorder/) runs on a server you control. This app asks it
// to record a room, and it reports back when the files are written. Both
// directions carry RECORDER_SECRET as a Bearer token.
import { same } from './secret';

export interface RecorderSettings {
  /** RECORDER_URL, without a trailing slash. */
  url: string;
  /** RECORDER_SECRET, 16 or more characters. */
  secret: string;
}

/** Asks the recorder to join the room. It answers at once and records until the room is empty. */
export async function startRecorder(settings: RecorderSettings, room: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl(`${settings.url}/record`, {
    method: 'POST',
    headers: { authorization: `Bearer ${settings.secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ room }),
    signal: AbortSignal.timeout(10_000),
  });
  // 409: it is recording this room already.
  if (!res.ok && res.status !== 409) throw new Error(`the recorder answered ${res.status}: ${await res.text()}`);
}

/** Whether the Authorization header of a request is the recorder's. */
export function fromRecorder(secret: string, authorization: string | undefined | null): boolean {
  return same(authorization ?? '', `Bearer ${secret}`);
}

export interface RecorderReport {
  room: string;
  files: string[];
  error?: string;
}

export function parseReport(body: unknown): RecorderReport | null {
  if (typeof body !== 'object' || body === null) return null;
  const { room, files, error } = body as Record<string, unknown>;
  if (typeof room !== 'string' || !/^interview-[0-9a-f]{10}$/.test(room)) return null;
  if (!Array.isArray(files) || files.length > 100 || !files.every((f) => typeof f === 'string' && /^[\w.@-]{1,200}$/.test(f))) return null;
  return { room, files, ...(typeof error === 'string' && error ? { error: error.slice(0, 500) } : {}) };
}
