// The live-stage server's routes, as the viewer app calls them. The server is
// the one of the live-stage example (../live-stage), unchanged: it tells
// viewers apart by a cookie that it sets on /api/join. React Native keeps
// cookies for each address on both platforms (CookieManager on Android,
// NSHTTPCookieStorage on iOS) and sends them back like a browser, so the app
// sends only a name. The server decides the room, the identity and whether a
// token can publish.
//
// This file imports nothing from React Native, so the tests run it in Node.

/** Where the server says this viewer is. */
export type Place = 'audience' | 'raised' | 'stage';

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

const PLACES: readonly string[] = ['audience', 'raised', 'stage'];

export class StageServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async post(path: string, payload?: object): Promise<Record<string, unknown>> {
    // credentials: 'include' sends the cookie and keeps the one the server
    // sets. It is React Native's default too; written out because the app
    // depends on it.
    const res = await this.fetchFn(`${this.base}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
    });
    if (res.status === 204) return {};
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (!res.ok) throw new ServerError(typeof body.error === 'string' ? body.error : `The server answered ${res.status}.`, res.status);
    return body;
  }

  private static place(body: Record<string, unknown>): Place {
    return PLACES.includes(String(body.state)) ? (body.state as Place) : 'audience';
  }

  private static withToken(body: Record<string, unknown>): { place: Place; token: string } {
    if (typeof body.token !== 'string') throw new ServerError('The server sent no token.', 500);
    return { place: StageServer.place(body), token: body.token };
  }

  /** Starts watching. The token is view-only, unless the host has brought this viewer on stage. */
  async join(name: string): Promise<{ place: Place; token: string }> {
    return StageServer.withToken(await this.post('/api/join', { name }));
  }

  /** A token for where the viewer is now: to move between the audience and the stage, and for getToken. */
  async token(): Promise<{ place: Place; token: string }> {
    return StageServer.withToken(await this.post('/api/token'));
  }

  /** Where the viewer is now. Asking also tells the server that the app is still open. */
  async me(): Promise<Place> {
    return StageServer.place(await this.post('/api/me'));
  }

  async hand(raised: boolean): Promise<Place> {
    return StageServer.place(await this.post('/api/hand', { raised }));
  }

  /** A guest steps off the stage by themselves. */
  async leaveStage(): Promise<void> {
    await this.post('/api/leave-stage');
  }
}
