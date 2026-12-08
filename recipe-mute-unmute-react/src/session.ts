// Talks to /api/token and /api/mute. The API key secret stays on the server;
// the page holds only a token and a "seat" (see api/_lib.js).

export interface Session {
  room: string;
  name: string;
  identity: string;
  role: 'host' | 'guest';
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

/** Asks for the first token. Throws with the server's message (a wrong passcode, a bad room name). */
export async function join(room: string, name: string, passcode: string): Promise<Session> {
  const r = await post<{ token: string; identity: string; role: Session['role']; seat: string }>('/api/token', {
    room,
    name,
    passcode: passcode || undefined,
  });
  return { room: room.trim().toLowerCase(), name, identity: r.identity, role: r.role, seat: r.seat, firstToken: r.token };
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

/** The host mutes `identity`'s microphone or camera, or lifts that mute. */
export async function hostMute(session: Session, identity: string, source: 'microphone' | 'camera', muted: boolean) {
  await post('/api/mute', { room: session.room, seat: session.seat, identity, source, muted });
}
