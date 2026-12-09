// Talks to /api/token and /api/host. The API key secret stays on the server;
// the page holds only a token and a "seat" (see api/_lib.js).

export interface Session {
  /** The session topic as typed (was the first argument of client.join). */
  topic: string;
  /** The room the server made from it. */
  room: string;
  name: string;
  identity: string;
  /** Joined with the host passcode: may mute, remove and end. */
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
 * Asks for the first token. Throws with the server's message (a bad topic, a
 * wrong passcode, too many requests). Was: fetch the signature from your
 * signature endpoint.
 */
export async function join(topic: string, name: string, passcode: string): Promise<Session> {
  const r = await post<{ token: string; identity: string; seat: string; host: boolean; room: string }>('/api/token', { topic, name, passcode });
  return { topic: topic.trim(), room: r.room, name, identity: r.identity, host: r.host, seat: r.seat, firstToken: r.token };
}

export type HostAction = 'mute' | 'allow' | 'remove' | 'end';

/** A host's action, done by the server (see api/host.js). `end` needs no identity. */
export async function hostAction(session: Session, action: HostAction, identity?: string): Promise<void> {
  await post('/api/host', { topic: session.topic, seat: session.seat, action, identity });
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
    const r = await post<{ token: string }>('/api/token', { topic: session.topic, name: session.name, seat: session.seat });
    return r.token;
  };
}
