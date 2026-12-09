// The Go recorder (recorder/) runs on a server you control. This app asks it
// to record a room, and it reports back when the files are written. Both
// directions carry RECORDER_SECRET as a Bearer token.
import { ConfigError } from './errors';
import { same } from './secret';

function settings(): { url: string; secret: string } {
  const url = process.env.RECORDER_URL;
  const secret = process.env.RECORDER_SECRET ?? '';
  if (!url || secret.length < 16) throw new ConfigError('Set RECORDER_URL and RECORDER_SECRET (16 or more characters) to record (see the README).');
  return { url: url.replace(/\/$/, ''), secret };
}

export function recorderConfigured(): boolean {
  return Boolean(process.env.RECORDER_URL && (process.env.RECORDER_SECRET ?? '').length >= 16);
}

/** Asks the recorder to join the room. It answers at once and records until the room is empty. */
export async function startRecorder(room: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const { url, secret } = settings();
  const res = await fetchImpl(`${url}/record`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ room }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok && res.status !== 409) throw new Error(`the recorder answered ${res.status}: ${await res.text()}`);
}

/** Whether a request comes from the recorder. */
export function fromRecorder(request: Request): boolean {
  const { secret } = settings();
  const given = request.headers.get('authorization') ?? '';
  return same(given, `Bearer ${secret}`);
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
