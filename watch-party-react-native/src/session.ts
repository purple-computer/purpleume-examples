// The watch-party server's two routes, as the app calls them. The server is
// the one of the watch-party example (../watch-party), unchanged: the invite
// is signed by the server and holds the room and the video, and a "seat"
// brings a friend back with the same identity when the SDK asks for a new
// token while reconnecting. The API key secret stays on the server.
//
// This file imports nothing from React Native, so the tests run it in Node.

export interface Session {
  invite: string;
  room: string;
  video: string;
  name: string;
  identity: string;
  seat: string;
  /** The token of the first join, used once. */
  firstToken: string | undefined;
}

/** The app's own link scheme, registered in AndroidManifest.xml and Info.plist. */
export const APP_SCHEME = 'purpleume-watchparty';

type Fetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class PartyServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async post<T>(path: string, body: unknown): Promise<T> {
    let res;
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error(`Cannot reach the party server at ${this.base}.`);
    }
    const data = ((await res.json().catch(() => null)) ?? {}) as { error?: unknown };
    if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : `The party server answered ${res.status}.`);
    return data as T;
  }

  /** The host starts a party with a video URL: the answer is the invite for the friends. */
  async startParty(passcode: string, video: string): Promise<string> {
    return (await this.post<{ invite: string }>('/api/party', { passcode, video })).invite;
  }

  /** The first token with an invite, and the party's room and video. */
  async join(invite: string, name: string): Promise<Session> {
    const r = await this.post<{ token: string; identity: string; seat: string; room: string; video: string }>('/api/token', { invite, name });
    return { invite, name, room: r.room, video: r.video, identity: r.identity, seat: r.seat, firstToken: r.token };
  }

  /** For Room.connect and getToken: the first token once, then a fresh one for the same seat. */
  tokenSource(session: Session): () => Promise<string> {
    let first = session.firstToken;
    return async () => {
      if (first) {
        const t = first;
        first = undefined;
        return t;
      }
      return (await this.post<{ token: string }>('/api/token', { invite: session.invite, name: session.name, seat: session.seat })).token;
    };
  }
}

const INVITE = /^[A-Za-z0-9_.-]+$/;

/**
 * The invite in a link: the web page's (https://.../#invite=...), the app's
 * own (purpleume-watchparty://join#invite=...), or the invite pasted alone.
 * Null when there is none.
 */
export function inviteFrom(text: string): string | null {
  const t = text.trim();
  const m = /[#?&]invite=([^&#\s]+)/.exec(t);
  const invite = m ? m[1] : t;
  return invite && INVITE.test(invite) ? invite : null;
}

/** The two links to send friends: the web page of the server, and the app's own. */
export function inviteLinks(base: string, invite: string): { web: string; app: string } {
  return { web: `${base.replace(/\/$/, '')}/#invite=${invite}`, app: `${APP_SCHEME}://join#invite=${invite}` };
}
