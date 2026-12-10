// The audio-rooms server's routes for listeners, as the app calls them. The
// server is the one of the audio-rooms-nextjs example, unchanged: /api/listener
// keeps the listener's name and a new identity in a signed cookie, which
// React Native keeps for each address and sends back like a browser. The
// host runs the talk from the server's web page.
//
// This file imports nothing from React Native, so the tests run it in Node.

export type Role = 'host' | 'speaker' | 'listener';

export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

type Fetch = (url: string, init: { method: 'POST'; credentials: 'include'; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export class TalkServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await this.fetchFn(`${this.base}${path}`, {
      method: 'POST',
      // Sends the listener cookie and keeps the one /api/listener sets.
      // React Native's default too; written out because the app depends on it.
      credentials: 'include',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new ServerError(typeof data.error === 'string' ? data.error : `The server answered ${res.status}.`, res.status);
    return data;
  }

  /** Enters the listener's name. The server picks the identity. */
  async enterName(name: string): Promise<void> {
    await this.post('/api/listener', { name });
  }

  /**
   * A token for the talk: a listener's, or a speaker's when `invite` is an
   * invitation the host sent to this listener and it has not expired. Asked
   * again on every reconnect.
   */
  async token(talk: string, invite: string | null): Promise<{ token: string; role: Role }> {
    const data = await this.post(`/api/talks/${encodeURIComponent(talk)}/token`, { invite });
    if (typeof data.token !== 'string') throw new ServerError('The server sent no token.', 500);
    return { token: data.token, role: data.role === 'speaker' || data.role === 'host' ? data.role : 'listener' };
  }
}
