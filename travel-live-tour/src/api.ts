// The live tour server's routes, as the app calls them in both modes.
// Nothing from React Native here, so the tests run it in Node.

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

export type Tour = { tour: string; title: string };

export class LiveServer {
  /** The guide's or the viewer's session. */
  private session = '';
  /** The guide's tour; a viewer's room is in the session. */
  private tour: Tour | undefined;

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

  /** Guide mode. */
  async signIn(name: string, passcode: string): Promise<void> {
    this.session = (await this.post<{ session: string }>('/api/guide/sign-in', { name, passcode })).session;
  }

  async newTour(title: string): Promise<Tour> {
    this.tour = await this.post<Tour>('/api/tours', { title });
    return this.tour;
  }

  /** A ticket for one viewer, as a link that opens the app. */
  async ticket(): Promise<string> {
    return (await this.post<{ link: string }>('/api/tickets', { tour: this.tour?.tour })).link;
  }

  async end(): Promise<void> {
    await this.post('/api/tours/end', { tour: this.tour?.tour });
  }

  /** Viewer mode: the ticket and a name give a session; answers the tour's title. */
  async redeem(ticket: string, name: string): Promise<string> {
    this.session = '';
    this.tour = undefined;
    const { session, title } = await this.post<{ session: string; title: string }>('/api/tickets/redeem', { ticket, name });
    this.session = session;
    return title;
  }

  /** A token for the tour, in either mode; the SDK calls it again when it reconnects. */
  async token(): Promise<string> {
    return (await this.post<{ token: string }>('/api/token', this.tour ? { tour: this.tour.tour } : {})).token;
  }
}
