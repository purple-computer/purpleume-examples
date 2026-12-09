// Talks to /api/token and /api/mute. The API key secret stays on the server;
// the page holds a token, a "seat" (see api/_lib.js) and, for the moderator,
// a proof that the mute route checks.

export type Role = 'publisher' | 'subscriber' | 'moderator';

export interface Session {
  appointment: string;
  room: string;
  name: string;
  role: Role;
  identity: string;
  seat: string;
  passcode: string | undefined;
  moderatorProof: string | undefined;
  firstToken: string | undefined;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

interface TokenAnswer {
  token: string;
  identity: string;
  room: string;
  seat: string;
  moderatorProof?: string;
}

/** Was: GET /appointments/812/session, which returned the session id and a token. */
export async function join(appointment: string, name: string, role: Role, passcode?: string): Promise<Session> {
  const r = await post<TokenAnswer>('/api/token', { appointment, name, role, passcode });
  return { appointment, room: r.room, name, role, identity: r.identity, seat: r.seat, passcode, moderatorProof: r.moderatorProof, firstToken: r.token };
}

/** For RoomProvider: the first token once, then a fresh one for the same seat (reconnects). */
export function tokenSource(session: Session): () => Promise<string> {
  let first = session.firstToken;
  return async () => {
    if (first) {
      const t = first;
      first = undefined;
      return t;
    }
    const { appointment, name, role, passcode, seat } = session;
    return (await post<TokenAnswer>('/api/token', { appointment, name, role, passcode, seat })).token;
  };
}

/** Was: session.forceMuteStream(stream). Now a request to your server. */
export async function setMicMuted(session: Session, target: string, muted: boolean): Promise<void> {
  await post('/api/mute', { room: session.room, identity: session.identity, moderatorProof: session.moderatorProof, target, muted });
}

/** The role from a participant's metadata: what connection.data carried on Vonage. */
export function roleOf(metadata: string | undefined): Role | undefined {
  try {
    const role = (JSON.parse(metadata ?? '') as { role?: unknown }).role;
    return role === 'publisher' || role === 'subscriber' || role === 'moderator' ? role : undefined;
  } catch {
    return undefined;
  }
}
