// Asks the token server (server/) for a connection token. No React Native
// here, so the tests run it in Node.

export type Session = {
  /** The token server's address, without a trailing slash. */
  server: string;
  /** The passcode the token server checks (CALL_PASSCODE on the server). */
  passcode: string;
  room: string;
  name: string;
  /**
   * Set from the server's first answer. Sent again when the SDK asks for a
   * fresh token, so that it is for the same participant.
   */
  identity?: string;
};

export class TokenError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'TokenError';
  }
}

type Fetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** A token for the session's room. Remembers the identity the server chose. */
export async function fetchToken(session: Session, fetchFn: Fetch = (url, init) => fetch(url, init)): Promise<string> {
  const res = await fetchFn(`${session.server}/api/token`, {
    method: 'POST',
    // The passcode goes in a header, never in the URL.
    headers: { authorization: `Bearer ${session.passcode}`, 'content-type': 'application/json' },
    body: JSON.stringify({ room: session.room, name: session.name, identity: session.identity }),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: unknown; identity?: unknown; error?: unknown };
  if (!res.ok || typeof body.token !== 'string' || typeof body.identity !== 'string') {
    throw new TokenError(typeof body.error === 'string' ? body.error : `The token server answered ${res.status}.`, res.status);
  }
  session.identity = body.identity;
  return body.token;
}

/** Room names the token server accepts: letters, digits, - and _, up to 64. */
export const ROOM_NAME = /^[A-Za-z0-9_-]{1,64}$/;
