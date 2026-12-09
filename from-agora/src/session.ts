// Talks to /api/token. The API key secret stays on the server; the page holds
// only a token and a "seat" (see api/_lib.js), which keeps the same uid
// across reconnects and role changes.

export type Role = 'host' | 'audience';

export interface Session {
  channel: string;
  name: string;
  role: Role;
  /** The Agora uid as a purpleUMe identity: "uid-1234567". */
  identity: string;
  seat: string;
  /** For changing roles: the host passcode, if one was typed. */
  passcode: string | undefined;
  /** The token of this join, used once. */
  firstToken: string | undefined;
}

interface TokenAnswer {
  token: string;
  identity: string;
  role: Role;
  seat: string;
}

async function post(body: unknown): Promise<TokenAnswer> {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as TokenAnswer;
}

/** Asks for the first token. Throws with the server's message. */
export async function join(channel: string, name: string, role: Role, passcode?: string): Promise<Session> {
  const r = await post({ channel, name, role, passcode });
  return { channel, name, role: r.role, identity: r.identity, seat: r.seat, passcode, firstToken: r.token };
}

/**
 * Was: client.setClientRole('host') or ('audience') on the joined client.
 * The role lives in the token here, so a role change asks for a new token for
 * the same seat; the page joins again with it.
 */
export async function changeRole(session: Session, role: Role, passcode = session.passcode): Promise<Session> {
  const r = await post({ channel: session.channel, name: session.name, role, passcode, seat: session.seat });
  return { ...session, role: r.role, passcode, firstToken: r.token };
}

/** For RoomProvider: this join's token once, then a fresh one for the same seat and role (reconnects). */
export function tokenSource(session: Session): () => Promise<string> {
  let first = session.firstToken;
  return async () => {
    if (first) {
      const t = first;
      first = undefined;
      return t;
    }
    const { channel, name, role, passcode, seat } = session;
    return (await post({ channel, name, role, passcode, seat })).token;
  };
}
