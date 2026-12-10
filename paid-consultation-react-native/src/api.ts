// The paid-consultation server's client routes, as the app calls them. The
// server is the one of the paid-consultation example (../paid-consultation),
// unchanged: it gives the client a random id in a cookie on the first
// booking, and opens a booking only to that cookie. React Native keeps
// cookies for each address on both platforms (CookieManager on Android,
// NSHTTPCookieStorage on iOS) and sends them back like a browser. The app
// sends a slot and a name; the server decides the price, the room and the
// identity.
//
// This file imports nothing from React Native, so the tests run it in Node.

/** Times are milliseconds since 1970 (UTC); prices in the smallest unit of the currency. */
export type Slot = { id: string; start: number; end: number; price: number; currency: string };

export type BookingStatus = 'pending' | 'paid' | 'expired';

export type BookingView = {
  id: string;
  status: BookingStatus;
  start: number;
  end: number;
  /** Joining is allowed from then until `end`. */
  joinFrom: number;
  clientName: string;
  /** Back to Stripe Checkout, while the payment is not finished. */
  checkoutUrl: string | null;
  /** The server's clock, so that the app counts down correctly. */
  now: number;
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

export class ConsultServer {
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

  /** The slots a client can book. */
  async slots(): Promise<Slot[]> {
    return ((await this.send('GET', '/api/slots')).slots as Slot[]) ?? [];
  }

  /** Holds the slot and answers with the Stripe Checkout page for it. */
  async book(slotId: string, name: string): Promise<{ bookingId: string; checkoutUrl: string }> {
    const body = await this.send('POST', '/api/bookings', { slotId, name });
    if (typeof body.bookingId !== 'string' || typeof body.checkoutUrl !== 'string') throw new ServerError('The server sent no booking.', 500);
    return { bookingId: body.bookingId, checkoutUrl: body.checkoutUrl };
  }

  async booking(id: string): Promise<BookingView> {
    return (await this.send('GET', `/api/bookings/${id}?as=client`)) as BookingView;
  }

  /** A token for the booking's room: paid, from five minutes before the start until the end. */
  async token(id: string): Promise<string> {
    const body = await this.send('POST', `/api/bookings/${id}/token?as=client`);
    if (typeof body.token !== 'string') throw new ServerError('The server sent no token.', 500);
    return body.token;
  }
}
