// The dating call server's routes, as the app calls them. The server is the
// one of the dating-call-flutter example (../dating-call-flutter/server),
// unchanged. The app keeps the session the server signs at sign-in and sends
// it as `Authorization: Bearer <session>`. It sends a call's id and nothing
// else: the server decides who may call whom, the room and the identity.
//
// This file imports nothing from React Native, so the tests run it in Node.

export type User = { id: string; name: string };

export type CallState = 'ringing' | 'active' | 'ended';
/** Why a call ended. */
export type EndReason = 'canceled' | 'declined' | 'missed' | 'hung_up' | 'lost' | 'reported' | 'moderation';

/** A call, from your side, as the server sees it. */
export type CallView = {
  /** Also the name of the call's room. */
  id: string;
  state: CallState;
  reason: EndReason | null;
  incoming: boolean;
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

type Fetch = (url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

function callOf(j: unknown): CallView | null {
  if (!j || typeof j !== 'object') return null;
  const c = j as Record<string, unknown>;
  const peer = c.peer as Record<string, unknown> | undefined;
  return {
    id: String(c.id),
    state: c.state as CallState,
    reason: (c.reason as EndReason | undefined) ?? null,
    incoming: c.direction === 'incoming',
    peer: { id: String(peer?.id ?? ''), name: String(peer?.name ?? '') },
    endedByMe: c.endedByMe === true,
  };
}

export class DatingServer {
  private session: string | undefined;

  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async send(method: 'GET' | 'POST', path: string, payload?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
    if (this.session) headers.authorization = `Bearer ${this.session}`;
    let res;
    try {
      res = await this.fetchFn(`${this.base}${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(payload ?? {}) : undefined });
    } catch (err) {
      throw new ServerError(`Cannot reach the server at ${this.base} (${err instanceof Error ? err.message : String(err)})`);
    }
    if (res.status === 204) return {};
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new ServerError(typeof body.error === 'string' ? body.error : `The server answered ${res.status}.`, res.status);
    return body;
  }

  /** The stand-in sign-in: be Alex or Sam. Returns you and your matches. */
  async signIn(user: string): Promise<{ me: User; matches: User[] }> {
    const b = await this.send('POST', '/api/sign-in', { user });
    if (typeof b.session !== 'string') throw new ServerError('The server sent no session.');
    this.session = b.session;
    return { me: b.user as User, matches: (b.matches as User[]) ?? [] };
  }

  get signedIn(): boolean {
    return !!this.session;
  }

  /** Your latest call, and a note to the server that you are still here. */
  async poll(): Promise<CallView | null> {
    return callOf((await this.send('GET', '/api/call')).call);
  }

  /** Rings one of your matches. */
  async call(to: string): Promise<CallView | null> {
    return callOf((await this.send('POST', '/api/call', { to })).call);
  }

  async accept(id: string): Promise<CallView | null> {
    return callOf((await this.send('POST', '/api/call/accept', { id })).call);
  }

  /** Cancel, decline or hang up: the server picks which from the call's state. */
  async end(id: string): Promise<CallView | null> {
    return callOf((await this.send('POST', '/api/call/end', { id })).call);
  }

  /** A token for the room of an answered call: to join, and for getToken. */
  async token(id: string): Promise<string> {
    const b = await this.send('POST', '/api/token', { id });
    if (typeof b.token !== 'string') throw new ServerError('The server sent no token.');
    return b.token;
  }

  /** Reports the other person in the call. The server removes them. */
  async report(id: string): Promise<void> {
    await this.send('POST', '/api/report', { id });
  }
}
