// Asks the token server (server/) for a connection token. The API key secret
// stays on the server; the app sends the passcode, the room and a name.

/** What `fetch` returns, as far as this file reads it (the tests pass a fake). */
export type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number; text(): Promise<string> }>;

export class TokenServerError extends Error {}

/**
 * Fetches tokens for one room. Keeps the seat of the first answer, so a fresh
 * token for a reconnection is for the same participant.
 */
export class TokenClient {
  private seat: string | undefined;

  constructor(
    readonly server: string,
    private readonly passcode: string,
    readonly room: string,
    private readonly name: string,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  /** Pass this as `getToken` too: the SDK calls it when it needs a fresh token. */
  readonly fetchToken = async (): Promise<string> => {
    const body = await this.post('/api/token', { room: this.room, name: this.name, seat: this.seat }, 200);
    if (typeof body.token !== 'string' || typeof body.seat !== 'string') {
      throw new TokenServerError('Token server: unexpected answer');
    }
    this.seat = body.seat;
    return body.token;
  };

  /**
   * Sends the call's summary to /api/call-stats. The seat says who sends it:
   * only someone who got a token for this room can file a record for it.
   */
  async report(record: object): Promise<void> {
    if (!this.seat) return;
    await this.post('/api/call-stats', { room: this.room, seat: this.seat, record }, 204);
  }

  private async post(path: string, payload: object, want: number): Promise<Record<string, unknown>> {
    let res: Awaited<ReturnType<Fetch>>;
    try {
      res = await this.fetchFn(`${this.server}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.passcode}` },
        body: JSON.stringify(payload),
      });
    } catch {
      throw new TokenServerError(`Cannot reach the token server at ${this.server}`);
    }
    const body = parse(await res.text());
    if (res.status !== want) {
      throw new TokenServerError(`Token server: ${typeof body.error === 'string' ? body.error : `HTTP ${res.status}`}`);
    }
    return body;
  }
}

function parse(text: string): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(text);
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
