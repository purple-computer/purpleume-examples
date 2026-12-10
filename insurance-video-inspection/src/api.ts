// The inspection server's routes, as the customer's app calls them. Nothing
// from React Native here, so the tests run it in Node.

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

export class InspectionServer {
  /** The customer's session, after join. */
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

  /** Opens the inspection with the code the adjuster sent; answers the claim number. */
  async join(code: string): Promise<string> {
    this.session = '';
    const { session, claim } = await this.post<{ session: string; claim: string }>('/api/inspections/join', { inspection: code });
    this.session = session;
    return claim;
  }

  /** A token for the inspection's room; the SDK calls it again when it reconnects. */
  async token(): Promise<string> {
    return (await this.post<{ token: string }>('/api/token', {})).token;
  }
}
