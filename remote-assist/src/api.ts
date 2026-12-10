// The remote assist server's routes, as the technician's app calls them. Nothing from React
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

export type Call = {
  /** The sealed call: sent back for the token and to end it. */
  call: string;
  job: string;
};

export class AssistServer {
  /** The technician's session, after signIn. */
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
    this.session = (await this.post<{ session: string }>('/api/tech/sign-in', { name, passcode })).session;
  }

  /** Call expert: a call for this work order. Experts see it on their console once the technician is in. */
  newCall(job: string): Promise<Call> {
    return this.post<Call>('/api/calls', { job });
  }

  /** A token for the call; the SDK calls it again when it reconnects. */
  async token(call: Call): Promise<string> {
    return (await this.post<{ token: string }>('/api/token', { call: call.call })).token;
  }

  /** Closes the room for both sides. */
  async end(call: Call): Promise<void> {
    await this.post('/api/calls/end', { call: call.call });
  }
}
