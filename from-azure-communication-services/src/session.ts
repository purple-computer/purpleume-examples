// Talks to your server: server.mjs, or the C# server in csharp/. Both answer
// the same requests. The API key secret stays there; the page holds only tokens.

export interface Session {
  room: string;
  name: string;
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

/** Signs in (a stand-in for your own sign-in) and asks for the first token. */
export async function join(room: string, name: string): Promise<Session> {
  await post('/api/session', { name });
  const r = await post<{ token: string; room: string }>('/api/token', { room });
  return { room: r.room, name, firstToken: r.token };
}

/** The first token once, then a fresh one for the signed-in user (reconnects). */
export function tokenSource(session: Session): () => Promise<string> {
  let first = session.firstToken;
  return async () => {
    if (first) {
      const t = first;
      first = undefined;
      return t;
    }
    return (await post<{ token: string }>('/api/token', { room: session.room })).token;
  };
}
