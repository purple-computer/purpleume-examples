// Talks to the functions in api/. The API key secret stays on the server; the
// page holds only a token and a "seat" (see api/_lib.js).

export interface Session {
  room: string;
  name: string;
  identity: string;
  host: boolean;
  seat: string;
  /** The token of the first join, used once. */
  firstToken: string | undefined;
}

export async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

/** Asks for the first token. Throws with the server's message (a bad room name, a wrong passcode). */
export async function join(room: string, name: string, passcode: string): Promise<Session> {
  const r = await post<{ token: string; identity: string; host: boolean; seat: string }>('/api/token', { room, name, passcode });
  return { room: room.trim().toLowerCase(), name, identity: r.identity, host: r.host, seat: r.seat, firstToken: r.token };
}

/**
 * For RoomProvider: the first token once, then a fresh one for the same seat.
 * Reconnects and Rejoin come back as the same participant.
 */
export function tokenSource(session: Session, useFirst: boolean): () => Promise<string> {
  let first = useFirst ? session.firstToken : undefined;
  return async () => {
    if (first) {
      const t = first;
      first = undefined;
      return t;
    }
    const r = await post<{ token: string }>('/api/token', { room: session.room, name: session.name, seat: session.seat });
    return r.token;
  };
}
