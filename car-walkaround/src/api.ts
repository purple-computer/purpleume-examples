// The walkaround server's routes, as the salesperson's app calls them. Nothing from React
// Native here, so the tests run it in Node.

export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

type Fetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type Walkaround = {
  /** The sealed walkaround: sent back for the token and to end it. */
  walkaround: string;
  vehicle: string;
  /** The page the buyer opens in a browser. */
  link: string;
};

export class WalkaroundServer {
  /** The salesperson's session, after signIn. */
  private session = '';

  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async post<T>(path: string, body: object): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    // The session goes in a header, never in the URL.
    if (this.session) headers.authorization = `Bearer ${this.session}`;
    const res = await this.fetchFn(`${this.base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { error?: unknown };
    if (!res.ok) throw new ServerError(typeof data.error === 'string' ? data.error : `The server answered ${res.status}.`, res.status);
    return data as T;
  }

  get signedIn(): boolean {
    return this.session !== '';
  }

  async signIn(name: string, passcode: string): Promise<void> {
    this.session = (await this.post<{ session: string }>('/api/sales/sign-in', { name, passcode })).session;
  }

  newWalkaround(vehicle: string): Promise<Walkaround> {
    return this.post<Walkaround>('/api/walkarounds', { vehicle });
  }

  /** A token for the walkaround's room; the SDK calls it again when it reconnects. */
  async token(w: Walkaround): Promise<string> {
    return (await this.post<{ token: string }>('/api/token', { walkaround: w.walkaround })).token;
  }

  /** Closes the room: the buyer is disconnected. */
  async end(w: Walkaround): Promise<void> {
    await this.post('/api/walkarounds/end', { walkaround: w.walkaround });
  }
}
