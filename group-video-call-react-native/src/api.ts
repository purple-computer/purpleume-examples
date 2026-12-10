// The group-video-call server's routes, as the app calls them. The server is
// the one of the group-video-call example (../group-video-call), unchanged:
// /join keeps the attendee (the identity the server made, the name and the
// meeting) in a signed cookie, and /token reads it. React Native keeps cookies
// for each address on both platforms (CookieManager on Android,
// NSHTTPCookieStorage on iOS) and sends them back like a browser, so the app
// needs nothing of its own for this.
//
// This file imports nothing from React Native, so the tests run it in Node.

export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

type Init = { method: 'POST'; credentials: 'include'; headers: Record<string, string>; body?: string };
type Fetch = (url: string, init: Init) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** A meeting id as the server makes them: ten letters or digits, a dash, twelve hex digits. */
const MEETING_ID = /^[a-km-np-z2-9]{10}-[0-9a-f]{12}$/;

/**
 * The meeting id in what someone pasted: the id itself, or a meeting link of
 * the web page (https://.../m/<id>). Spaces and capitals do not matter. Null
 * when it is neither.
 */
export function meetingIdFrom(text: string): string | null {
  const t = text.trim().toLowerCase();
  const fromLink = t.match(/\/m\/([^/?#\s]+)/);
  const id = fromLink ? fromLink[1] : t;
  return MEETING_ID.test(id) ? id : null;
}

export class MeetingServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async post(path: string, body?: Record<string, unknown>): Promise<unknown> {
    let res;
    try {
      // credentials: 'include' sends the cookie and keeps the one the server
      // sets. It is React Native's default too; written out because the app
      // depends on it.
      res = await this.fetchFn(`${this.base}${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: body ? { accept: 'application/json', 'content-type': 'application/json' } : { accept: 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ServerError(`Cannot reach the meeting server at ${this.base}.`, 0);
    }
    const answer = (await res.json().catch(() => ({}))) as { error?: unknown } | null;
    if (!res.ok) {
      const error = typeof answer?.error === 'string' ? answer.error : `The meeting server answered ${res.status}.`;
      throw new ServerError(error, res.status);
    }
    return answer;
  }

  /** A new meeting id. The host passcode stands in for your sign-in. */
  async createMeeting(passcode: string): Promise<string> {
    const answer = (await this.post('/api/meetings', { passcode })) as { id?: unknown };
    if (typeof answer.id !== 'string') throw new ServerError('The meeting server sent no meeting id.', 200);
    return answer.id;
  }

  /** Enters your name for the meeting. The server makes your identity and keeps it in its cookie. */
  async join(meetingId: string, name: string): Promise<void> {
    await this.post(`/api/meetings/${encodeURIComponent(meetingId)}/join`, { name });
  }

  /** A token for the meeting's room, valid for ten minutes. The SDK calls this again when it reconnects. */
  async token(meetingId: string): Promise<string> {
    const answer = (await this.post(`/api/meetings/${encodeURIComponent(meetingId)}/token`)) as { token?: unknown };
    if (typeof answer.token !== 'string') throw new ServerError('The meeting server sent no token.', 200);
    return answer.token;
  }
}
