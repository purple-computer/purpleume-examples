// Talks to /api/token and /api/host. The API key secret stays on the server;
// the page holds only a token and a "seat" (see api/_lib.js).

export interface Session {
  room: string;
  name: string;
  identity: string;
  /** Joined to watch: consumes everything, produces nothing. */
  viewer: boolean;
  /** Joined with the host passcode: may pause and close other peers. */
  host: boolean;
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

/**
 * Asks for the first token. Throws with the server's message (a bad room
 * name, a wrong passcode, too many requests). Was: open the protoo WebSocket
 * and send getRouterRtpCapabilities and join.
 */
export async function join(room: string, name: string, viewer: boolean, passcode: string): Promise<Session> {
  const r = await post<{ token: string; identity: string; seat: string }>('/api/token', { room, name, viewer, passcode });
  return {
    room: room.trim().toLowerCase(),
    name,
    identity: r.identity,
    viewer: r.identity.startsWith('viewer-'),
    host: r.identity.startsWith('host-'),
    seat: r.seat,
    firstToken: r.token,
  };
}

export type HostAction = 'pause-mic' | 'pause-webcam' | 'resume' | 'close-peer';

/** A host's action on another peer, done by the server (see api/host.js). */
export async function hostAction(session: Session, action: HostAction, identity: string): Promise<void> {
  await post('/api/host', { room: session.room, seat: session.seat, action, identity });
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
