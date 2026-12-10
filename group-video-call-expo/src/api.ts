// The group-video-call server's routes, as the app calls them. The server is
// the one of the group-video-call example (../group-video-call), unchanged:
// after /join it knows the person by a signed cookie, which React Native
// keeps for each address and sends back like a browser. The app never picks
// a room or an identity.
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

type Fetch = (url: string, init: { method: 'POST'; credentials: 'include'; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export class MeetingServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async post(path: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const res = await this.fetchFn(`${this.base}${path}`, {
      method: 'POST',
      // Sends the cookie and keeps the one the server sets. React Native's
      // default too; written out because the app depends on it.
      credentials: 'include',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new ServerError(typeof data.error === 'string' ? data.error : `The server answered ${res.status}.`, res.status);
    return data;
  }

  /** A new meeting id. The passcode (HOST_PASSCODE on the server) stands in for your sign-in. */
  async create(passcode: string): Promise<string> {
    const data = await this.post('/api/meetings', { passcode });
    if (typeof data.id !== 'string') throw new ServerError('The server sent no meeting id.', 500);
    return data.id;
  }

  /** Enters a name for the meeting. The server makes the identity and keeps it in its cookie. */
  async join(meeting: string, name: string): Promise<void> {
    await this.post(`/api/meetings/${encodeURIComponent(meeting)}/join`, { name });
  }

  /** A token for the meeting's room; also the SDK's getToken when it reconnects. */
  async token(meeting: string): Promise<string> {
    const data = await this.post(`/api/meetings/${encodeURIComponent(meeting)}/token`);
    if (typeof data.token !== 'string') throw new ServerError('The server sent no token.', 500);
    return data.token;
  }

  /** The meeting's page on the server, to send to people who join from a browser. */
  link(meeting: string): string {
    return `${this.base}/m/${meeting}`;
  }
}

/** A meeting id as the server makes them: ten letters or digits, a dash and twelve hex digits. */
export const MEETING_ID = /^[a-km-np-z2-9]{10}-[0-9a-f]{12}$/;

/**
 * The meeting id in what someone pasted: the id itself, the server's link
 * (`https://.../m/<id>`) or the app's link (`groupvideocall://m/<id>`).
 */
export function meetingIdFrom(input: string): string | null {
  const text = input.trim();
  const m = text.match(/(?:^|\/m\/)([a-km-np-z2-9]{10}-[0-9a-f]{12})(?:[/?#]|$)/);
  return m ? m[1] : null;
}
