// Asks the token server (server/) for a connection token, and again whenever
// the SDK reconnects and needs a fresh one (the getToken option of
// Room.connect). This file imports nothing from React Native, so the tests
// run it in Node.

/**
 * The token server in server/. The Android emulator and a phone on USB reach
 * it through `adb reverse tcp:3001 tcp:3001`, the iOS Simulator directly. For
 * a phone without the cable, put the https:// address of your deployed
 * server/ here.
 */
export const TOKEN_SERVER = 'http://127.0.0.1:3001';

/** A refusal from the token server, or a network error on the way there. */
export class TokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenError';
  }
}

type Fetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * One person in one room. The first answer carries a "seat"; later requests
 * send it back, so a reconnect stays the same participant.
 */
export class TokenClient {
  private seat: string | undefined;

  constructor(
    readonly baseUrl: string,
    private readonly passcode: string,
    readonly room: string,
    readonly name: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  /** A new token for the room. Throws TokenError. */
  readonly fetch = async (): Promise<string> => {
    let res: Awaited<ReturnType<Fetch>>;
    // Give up after 10 seconds, so a reconnect does not wait on a dead server.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 10_000);
    try {
      res = await this.fetchFn(`${this.baseUrl}/api/token`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.passcode}`, 'content-type': 'application/json' },
        body: JSON.stringify({ room: this.room, name: this.name, seat: this.seat }),
        signal: abort.signal,
      });
    } catch (err) {
      throw new TokenError(`Could not reach the token server at ${this.baseUrl} (${String(err)})`);
    } finally {
      clearTimeout(timer);
    }
    const body = ((await res.json().catch(() => null)) ?? {}) as { token?: unknown; seat?: unknown; error?: unknown };
    if (!res.ok || typeof body.token !== 'string') {
      throw new TokenError(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`);
    }
    if (typeof body.seat === 'string') this.seat = body.seat;
    return body.token;
  };
}
