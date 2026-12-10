// The random-voice-chat server's routes, as the app calls them. The server is
// the one of the random-voice-chat example (../random-voice-chat), unchanged:
// it tells devices apart by a random id in a cookie that it sets on the first
// /api/match. React Native keeps cookies for each address on both platforms
// and sends them back, like a browser, so the app stays the same device.
//
// This file imports nothing from React Native, so the tests run it in Node.

/** A random nickname and colour for this call, made by the server. */
export type Me = { nickname: string; colour: string };

export type MatchAnswer =
  | { status: 'waiting' }
  | { status: 'matched'; token: string; me: Me }
  /** Reported: out of matching for a day. */
  | { status: 'banned' }
  /** Too many requests: wait a few seconds and ask again. */
  | { status: 'slow' };

export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

type Fetch = (url: string, init: { method: string; credentials: 'include'; headers: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export class VoiceServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private post(path: string) {
    // credentials: 'include' sends the cookie and keeps the one the server
    // sets. It is React Native's default too; written out because the app
    // depends on it.
    return this.fetchFn(`${this.base}${path}`, { method: 'POST', credentials: 'include', headers: { accept: 'application/json' } });
  }

  /** Joins the queue, or answers with a voice-only token once someone is paired with us. */
  async match(): Promise<MatchAnswer> {
    const res = await this.post('/api/match');
    if (res.status === 403) return { status: 'banned' };
    if (res.status === 429) return { status: 'slow' };
    const body = (await res.json().catch(() => ({}))) as { status?: string; token?: unknown; nickname?: unknown; colour?: unknown; error?: string };
    if (!res.ok) throw new ServerError(body.error ?? `The server answered ${res.status}.`, res.status);
    if (body.status === 'matched' && typeof body.token === 'string') {
      return {
        status: 'matched',
        token: body.token,
        me: { nickname: typeof body.nickname === 'string' ? body.nickname : 'You', colour: typeof body.colour === 'string' ? body.colour : '#888888' },
      };
    }
    return { status: 'waiting' };
  }

  /** A fresh token for the current match, for the SDK's getToken. */
  async token(): Promise<string> {
    const res = await this.post('/api/token');
    const body = (await res.json().catch(() => ({}))) as { token?: unknown; error?: string };
    if (!res.ok || typeof body.token !== 'string') throw new ServerError(body.error ?? `The server answered ${res.status}.`, res.status);
    return body.token;
  }

  /** Out of the queue and out of the current match. */
  async leave(): Promise<void> {
    await this.post('/api/leave');
  }

  /** Reports the stranger we are paired with; the server knows who that is. True when it went through. */
  async report(): Promise<boolean> {
    return (await this.post('/api/report')).ok;
  }
}

/** The stranger's colour, from their token's metadata (`{"colour":"#..."}`). */
export function colourOf(metadata: string | undefined): string | undefined {
  if (!metadata) return undefined;
  try {
    const colour = (JSON.parse(metadata) as { colour?: unknown }).colour;
    return typeof colour === 'string' && /^#[0-9a-fA-F]{6}$/.test(colour) ? colour : undefined;
  } catch {
    return undefined;
  }
}
