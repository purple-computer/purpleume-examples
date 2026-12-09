// Talks to /api/token. The API key secret stays on the server; the page holds
// only a token and a "seat" (see api/_lib.js).

export interface Session {
  room: string;
  name: string;
  identity: string;
  seat: string;
  /** The room's class from the server, for example `720p`: the top layer. */
  maxResolution: string;
  /** The token of the first join, used once. */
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

/** Asks for the first token. Throws with the server's message (a bad room name, too many requests). */
export async function join(room: string, name: string): Promise<Session> {
  const r = await post<{ token: string; identity: string; seat: string; maxResolution: string }>('/api/token', { room, name });
  return { room: room.trim().toLowerCase(), name, identity: r.identity, seat: r.seat, maxResolution: r.maxResolution, firstToken: r.token };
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
    const r = await post<{ token: string }>('/api/token', { room: session.room, name: session.name, seat: session.seat });
    return r.token;
  };
}
