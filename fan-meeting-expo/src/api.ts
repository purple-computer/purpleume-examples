// The fan-meeting server's routes for fans, as the app calls them. The server
// is the one of the fan-meeting example (../fan-meeting), unchanged: after
// /api/redeem it knows the fan by the ticket code in a cookie, which React
// Native keeps for each address and sends back like a browser.
//
// This file imports nothing from React Native, so the tests run it in Node.

export type TurnStatus = 'unused' | 'queued' | 'called' | 'live' | 'used';

/** GET /api/turn: the fan's place in the queue, or their turn. */
export type Turn = {
  status: TurnStatus;
  name: string;
  /** Place in the queue, from 1; 0 when not queued. */
  position: number;
  turnSeconds: number;
  /** When the turn ends, on the server's clock; 0 until the fan is in the room. */
  endsAt: number;
  /** The server's clock when it answered. */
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

type Fetch = (url: string, init: { method: 'GET' | 'POST'; credentials: 'include'; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export class FanServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await this.fetchFn(`${this.base}${path}`, {
      method,
      // Sends the ticket cookie and keeps the one /api/redeem sets. React
      // Native's default too; written out because the app depends on it.
      credentials: 'include',
      headers: method === 'POST' ? { 'content-type': 'application/json', accept: 'application/json' } : { accept: 'application/json' },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new ServerError(typeof data.error === 'string' ? data.error : `The server answered ${res.status}.`, res.status);
    return data;
  }

  /** Puts the ticket in the queue under the name the talent will see. */
  async redeem(code: string, name: string): Promise<void> {
    await this.call('POST', '/api/redeem', { code, name });
  }

  /** Where the fan is. Null when the server does not know the ticket (redeem first). */
  async turn(): Promise<Turn | null> {
    try {
      return (await this.call('GET', '/api/turn')) as Turn;
    } catch (err) {
      if (err instanceof ServerError && err.status === 401) return null;
      throw err;
    }
  }

  /** The fan's token for the talent's room, only while it is their turn. Also the SDK's getToken. */
  async token(): Promise<string> {
    const data = await this.call('POST', '/api/token');
    if (typeof data.token !== 'string') throw new ServerError('The server sent no token.', 500);
    return data.token;
  }
}
