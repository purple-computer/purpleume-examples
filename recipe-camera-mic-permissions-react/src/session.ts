// Talks to /api/token. The API key secret stays on the server; the page holds
// only a token and a "seat" (see api/_lib.js).

/** What the person will send, from the device check. */
export interface Choice {
  camera: boolean;
  microphone: boolean;
}

export interface Session extends Choice {
  room: string;
  name: string;
  identity: string;
  seat: string;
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

/** Asks for the first token, for the sources in `choice`. Throws with the server's message. */
export async function join(room: string, name: string, choice: Choice): Promise<Session> {
  const r = await post<{ token: string; identity: string; seat: string }>('/api/token', { room, name, ...choice });
  return { room: room.trim().toLowerCase(), name, ...choice, identity: r.identity, seat: r.seat, firstToken: r.token };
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
    const { room, name, camera, microphone, seat } = session;
    const r = await post<{ token: string }>('/api/token', { room, name, camera, microphone, seat });
    return r.token;
  };
}
