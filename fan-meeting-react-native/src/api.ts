// The fan-meeting server's fan routes, as the app calls them. The server is
// the one of the fan-meeting example (../fan-meeting), unchanged: /api/redeem
// keeps the ticket code in a cookie, and /api/turn and /api/token read it.
// React Native keeps cookies for each address on both platforms
// (CookieManager on Android, NSHTTPCookieStorage on iOS) and sends them back
// like a browser, so the app needs nothing of its own for this.
//
// This file imports nothing from React Native, so the tests run it in Node.
import type { Turn } from './turn';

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

export class FanServer {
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
        headers: method === 'POST' ? { accept: 'application/json', 'content-type': 'application/json' } : { accept: 'application/json' },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      });
    } catch {
      throw new ServerError(`Cannot reach the event server at ${this.base}.`, 0);
    }
    const answer = (await res.json().catch(() => ({}))) as Record<string, unknown> | null;
    if (!res.ok) throw new ServerError(typeof answer?.error === 'string' ? answer.error : `The event server answered ${res.status}.`, res.status);
    return answer ?? {};
  }

  /** Puts the ticket in the queue with the name the talent will see. Opening a queued ticket again is fine. */
  async redeem(code: string, name: string): Promise<void> {
    await this.call('POST', '/api/redeem', { code, name });
  }

  /** Your place in the queue or your turn; each call also moves the event on. Null when no ticket was redeemed here. */
  async turn(): Promise<Turn | null> {
    try {
      return (await this.call('GET', '/api/turn')) as unknown as Turn;
    } catch (err) {
      if (err instanceof ServerError && err.status === 401) return null;
      throw err;
    }
  }

  /** The token for the talent's room, only while it is your turn. The SDK calls it again when it reconnects. */
  async token(): Promise<string> {
    const answer = await this.call('POST', '/api/token');
    if (typeof answer.token !== 'string') throw new ServerError('The event server sent no token.', 200);
    return answer.token;
  }
}
