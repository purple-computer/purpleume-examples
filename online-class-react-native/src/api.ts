// The online-class server's routes, as the student app calls them. The
// server is the one of the online-class example (../online-class), unchanged:
// it keeps who the student is behind a cookie that it sets on /api/join.
// React Native keeps cookies for each address on both platforms
// (CookieManager on Android, NSHTTPCookieStorage on iOS) and sends them back
// like a browser, so the app sends only the class code and a name. The server
// decides the room, the identity and whether the student may publish.
//
// This file imports nothing from React Native, so the tests run it in Node.

export type Me =
  | { role: null; ended?: boolean }
  | { role: 'student'; code: string; name: string; allowed: boolean }
  | { role: 'teacher'; code: string };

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

export class ClassServer {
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
    if (res.status === 204) return {};
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (!res.ok) throw new ServerError(typeof body.error === 'string' ? body.error : `The server answered ${res.status}.`, res.status);
    return body;
  }

  /** Who this app is in which class, so that a restart goes back into the class. */
  async me(): Promise<Me> {
    return (await this.send('GET', '/api/me')) as Me;
  }

  /** Joins the class with its code and the student's name. */
  async join(code: string, name: string): Promise<void> {
    await this.send('POST', '/api/join', { code, name });
  }

  /**
   * A token for the class: to join, to join again after the teacher allowed
   * or stopped the student speaking, and for the SDK's getToken.
   */
  async token(): Promise<string> {
    const body = await this.send('POST', '/api/token');
    if (typeof body.token !== 'string') throw new ServerError('The server sent no token.', 500);
    return body.token;
  }

  /** Leaves the class. To come back, the student joins again with the code. */
  async leave(): Promise<void> {
    await this.send('POST', '/api/leave');
  }
}
