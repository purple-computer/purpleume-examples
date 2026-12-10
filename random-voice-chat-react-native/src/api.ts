// The random-voice-chat server's routes, as the app calls them. The server is
// the one of the random-voice-chat example (../random-voice-chat), unchanged:
// it tells devices apart by an anonymous id in a cookie that it sets on the
// first /api/match. React Native keeps cookies for each address on both
// platforms (CookieManager on Android, NSHTTPCookieStorage on iOS) and sends
// them back like a browser, so the app is one device for as long as the
// cookie lasts.
//
// This file imports nothing from React Native, so the tests run it in Node.

export type MatchAnswer =
  | { status: 'waiting' }
  /** Paired: a voice-only token for a new room, and the nickname and colour the stranger sees. */
  | { status: 'matched'; token: string; nickname: string; colour: string }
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

  private async post(path: string) {
    try {
      // credentials: 'include' sends the cookie and keeps the one the server
      // sets. It is React Native's default too; written out because the app
      // depends on it.
      return await this.fetchFn(`${this.base}${path}`, { method: 'POST', credentials: 'include', headers: { accept: 'application/json' } });
    } catch {
      throw new ServerError(`Cannot reach the server at ${this.base}.`, 0);
    }
  }

  /** Joins the queue, or answers with a token once someone is paired with us. */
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
        nickname: typeof body.nickname === 'string' ? body.nickname : 'You',
        colour: typeof body.colour === 'string' ? body.colour : '#888888',
      };
    }
    return { status: 'waiting' };
  }

  /** A fresh token for the current match, for the SDK's getToken. */
  async token(): Promise<string> {
    const res = await this.post('/api/token');
    const body = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
    if (!res.ok || typeof body.token !== 'string') throw new ServerError(body.error ?? `The server answered ${res.status}.`, res.status);
    return body.token;
  }

  /** Out of the queue and out of the current match. */
  async leave(): Promise<void> {
    await this.post('/api/leave').catch(() => undefined);
  }

  /** Reports the stranger. The server knows who that is, so the app sends nothing about them. True when it went through. */
  async report(): Promise<boolean> {
    const res = await this.post('/api/report');
    return res.ok;
  }
}
