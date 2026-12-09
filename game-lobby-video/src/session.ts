// Talks to api/. The API key secret stays on the server; the page holds only
// tokens, the lobby code, a "seat" and, for the host, the host key.

export interface Session {
  code: string;
  lobby: string;
  name: string;
  identity: string;
  seat: string;
  /** Only the creator of the lobby has it (kept in sessionStorage, never in the URL). */
  hostKey: string | undefined;
  firstToken: string | undefined;
}

export async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { status: res.status });
  return data as T;
}

export async function createLobby(): Promise<string> {
  const r = await post<{ code: string; hostKey: string; lobby: string }>('/api/lobby', {});
  sessionStorage.setItem(`host:${r.lobby}`, r.hostKey);
  return r.code;
}

export async function join(code: string, name: string): Promise<Session> {
  const r = await post<{ token: string; identity: string; seat: string; lobby: string }>('/api/token', { code, name });
  const hostKey = sessionStorage.getItem(`host:${r.lobby}`) ?? undefined;
  return { code, name, lobby: r.lobby, identity: r.identity, seat: r.seat, hostKey, firstToken: r.token };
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
    return (await post<{ token: string }>('/api/token', { code: session.code, name: session.name, seat: session.seat })).token;
  };
}

export const startMatch = (s: Session) => post<{ match: string }>('/api/start', { code: s.code, seat: s.seat, hostKey: s.hostKey });

export const teamToken = (s: Session, match: string) =>
  post<{ token: string; room: string; team: 'a' | 'b' }>('/api/team-token', { code: s.code, seat: s.seat, name: s.name, match });

export const report = (s: Session, target: string) =>
  post<{ removed: boolean }>('/api/report', { code: s.code, seat: s.seat, target, hostKey: s.hostKey });

export function codeFromHash(hash: string): string | null {
  const m = /^#lobby=(lobby-[0-9a-f]{8}\.[\w-]{43})$/.exec(hash);
  return m ? m[1] : null;
}
