// The routes of the server in server/, as the app calls them. The app keeps
// the session the server signs at sign-in and sends it as
// `Authorization: Bearer <session>`. It sends a call's id and nothing else:
// the server decides who may call whom, the room and the identity.
//
// This file imports nothing from React Native, so the tests run it in Node.

export type User = { id: string; name: string };

/** A call, from your side, as the server sees it. */
export type CallView = {
  /** Also the name of the call's room. */
  id: string;
  state: 'ringing' | 'active' | 'ended';
  /** Why it ended: canceled, declined, missed, hung_up, lost, reported or moderation. */
  reason: string | null;
  direction: 'incoming' | 'outgoing';
  peer: User;
  endedByMe: boolean;
};

export class ServerError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class DatingServer {
  private session: string | null = null;

  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async send(method: 'GET' | 'POST', path: string, payload?: object): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (method === 'POST') headers['content-type'] = 'application/json';
    if (this.session) headers.authorization = `Bearer ${this.session}`;
    let res;
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify(payload ?? {}) : undefined,
      });
    } catch (err) {
      throw new ServerError(`Cannot reach the server at ${this.base} (${err instanceof Error ? err.message : String(err)})`);
    }
    if (res.status === 204) return {};
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (!res.ok) throw new ServerError(typeof body.error === 'string' ? body.error : `The server answered ${res.status}.`, res.status);
    return body;
  }

  /** The stand-in sign-in: be Alex or Sam. Returns you and your matches. */
  async signIn(userId: string): Promise<{ me: User; matches: User[] }> {
    const body = await this.send('POST', '/api/sign-in', { user: userId });
    if (typeof body.session !== 'string') throw new ServerError('The server sent no session.');
    this.session = body.session;
    return { me: body.user as User, matches: (body.matches as User[]) ?? [] };
  }

  /** Your latest call, and a note to the server that you are still here. */
  async poll(): Promise<CallView | null> {
    return callFrom(await this.send('GET', '/api/call'));
  }

  /** Rings one of your matches. */
  async call(to: string): Promise<CallView | null> {
    return callFrom(await this.send('POST', '/api/call', { to }));
  }

  async accept(id: string): Promise<CallView | null> {
    return callFrom(await this.send('POST', '/api/call/accept', { id }));
  }

  /** Cancel, decline or hang up: the server picks which from the call's state. */
  async end(id: string): Promise<CallView | null> {
    return callFrom(await this.send('POST', '/api/call/end', { id }));
  }

  /** A token for the room of an answered call: to join, and for getToken. */
  async token(id: string): Promise<string> {
    const body = await this.send('POST', '/api/token', { id });
    if (typeof body.token !== 'string') throw new ServerError('The server sent no token.');
    return body.token;
  }

  /** Reports the other person in the call. The server removes them. */
  async report(id: string): Promise<void> {
    await this.send('POST', '/api/report', { id });
  }
}

function callFrom(body: Record<string, unknown>): CallView | null {
  const call = body.call as CallView | null | undefined;
  return call && typeof call.id === 'string' ? call : null;
}
