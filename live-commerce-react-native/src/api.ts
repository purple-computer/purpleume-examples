// The live-commerce server's routes, as the app calls them. The server is the
// one of the live-commerce example (../live-commerce), unchanged: /api/join
// keeps your name and role in a signed cookie, and every other route reads
// it. React Native keeps cookies for each address on both platforms
// (CookieManager on Android, NSHTTPCookieStorage on iOS) and sends them back
// like a browser, so the app needs nothing of its own for this.
//
// This file imports nothing from React Native, so the tests run it in Node.
import type { Card } from './show';

export type Role = 'host' | 'viewer';

export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

type Init = { method: 'GET' | 'POST'; credentials: 'include'; headers: Record<string, string>; body?: string };
type Fetch = (url: string, init: Init) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ShowServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    let res;
    try {
      // credentials: 'include' sends the cookie and keeps the one the server
      // sets. It is React Native's default too; written out because the app
      // depends on it.
      res = await this.fetchFn(`${this.base}${path}`, {
        method,
        credentials: 'include',
        headers: body ? { accept: 'application/json', 'content-type': 'application/json' } : { accept: 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ServerError(`Cannot reach the show server at ${this.base}.`, 0);
    }
    const answer = (await res.json().catch(() => ({}))) as Record<string, unknown> | null;
    if (!res.ok) throw new ServerError(typeof answer?.error === 'string' ? answer.error : `The show server answered ${res.status}.`, res.status);
    return answer ?? {};
  }

  /** Signs in for the show: with the host passcode you go live, without one you watch. */
  async join(name: string, passcode: string): Promise<Role> {
    const answer = await this.call('POST', '/api/join', passcode ? { name, passcode } : { name });
    return answer.role === 'host' ? 'host' : 'viewer';
  }

  /** A token for the show's room. The SDK calls this again when it reconnects. */
  async token(): Promise<string> {
    const answer = await this.call('POST', '/api/token');
    if (typeof answer.token !== 'string') throw new ServerError('The show server sent no token.', 200);
    return answer.token;
  }

  /** The card on screen now, for a viewer who arrives late. */
  async currentCard(): Promise<Card | null> {
    const answer = await this.call('GET', '/api/show');
    return (answer.card as Card | null | undefined) ?? null;
  }

  /** The host's Show now. The server builds the card from its catalog and sends it to the room. */
  async show(productId: string): Promise<Card> {
    return (await this.call('POST', '/api/show', { productId })).card as Card;
  }

  /** Buy on the card: one order of the product on screen. The new stock reaches every card as a message. */
  async buy(productId: string): Promise<{ orderId: string; card: Card }> {
    const answer = await this.call('POST', '/api/buy', { productId });
    return { orderId: String((answer.order as { id?: unknown } | undefined)?.id ?? ''), card: answer.card as Card };
  }
}
