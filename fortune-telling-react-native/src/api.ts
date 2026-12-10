// The fortune-telling server's client routes, as the app calls them. The
// server is the one of the fortune-telling example (../fortune-telling),
// unchanged: it gives the client a random id in a cookie on the first
// reading, and opens a reading only to that cookie. React Native keeps
// cookies for each address on both platforms (CookieManager on Android,
// NSHTTPCookieStorage on iOS) and sends them back like a browser. The app
// sends a name and a number of minutes; the server decides the price, the
// room and the identity.
//
// This file imports nothing from React Native, so the tests run it in Node.

export type Status = { readerAvailable: boolean; pricePerMinute: number; currency: string; choices: number[] };

export type ReadingStatus = 'pending' | 'authorized' | 'settling' | 'charged' | 'released' | 'expired';

export type ReadingView = {
  id: string;
  status: ReadingStatus;
  maxMinutes: number;
  pricePerMinute: number;
  currency: string;
  togetherSeconds: number;
  minutesSoFar: number;
  ended: boolean;
  endReason: string | null;
  billedMinutes: number | null;
  amount: number | null;
  inRoom: Array<'reader' | 'client'>;
  /** The Stripe Checkout page, while the hold is not in place yet. */
  checkoutUrl: string | null;
};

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
  init: { method: string; credentials: 'include'; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ReadingsServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async send(method: 'GET' | 'POST', path: string, payload?: object): Promise<Record<string, unknown>> {
    // credentials: 'include' sends the cookie and keeps the one the server
    // sets. It is React Native's default too; written out because the app
    // depends on it.
    const res = await this.fetchFn(`${this.base}${path}`, {
      method,
      credentials: 'include',
      headers: payload ? { accept: 'application/json', 'content-type': 'application/json' } : { accept: 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (!res.ok) throw new ServerError(typeof body.error === 'string' ? body.error : `The server answered ${res.status}.`, res.status);
    return body;
  }

  /** Whether the reader is available, the price of a minute and the lengths a client can buy. */
  async status(): Promise<Status> {
    return (await this.send('GET', '/api/status')) as Status;
  }

  /** Starts a reading. The answer is the Stripe Checkout page where the client puts a hold on their card. */
  async start(name: string, minutes: number): Promise<{ readingId: string; checkoutUrl: string }> {
    const body = await this.send('POST', '/api/readings', { name, minutes });
    if (typeof body.readingId !== 'string' || typeof body.checkoutUrl !== 'string') throw new ServerError('The server sent no reading.', 500);
    return { readingId: body.readingId, checkoutUrl: body.checkoutUrl };
  }

  /** The reading's status and the minutes so far. */
  async reading(id: string): Promise<ReadingView> {
    return (await this.send('GET', `/api/readings/${id}?as=client`)) as ReadingView;
  }

  /** A token for the reading's room: only once Stripe holds the payment, never after the end. */
  async token(id: string): Promise<string> {
    const body = await this.send('POST', `/api/readings/${id}/token?as=client`);
    if (typeof body.token !== 'string') throw new ServerError('The server sent no token.', 500);
    return body.token;
  }

  /** Ends the reading. Before anyone joined, this releases the whole hold. */
  async end(id: string): Promise<void> {
    await this.send('POST', `/api/readings/${id}/end?as=client`);
  }
}
