// Talks to src/routes/api. The API key secret stays on the server; the page
// holds only a token, the party's invite and a "seat" (see
// src/lib/server/party.ts).

export interface Session {
  invite: string;
  room: string;
  video: string;
  name: string;
  identity: string;
  seat: string;
  /** The token of the first join, used once. */
  firstToken: string | undefined;
}

/** POSTs JSON to a route and returns its answer, or throws its `error`. */
async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `${path}: HTTP ${res.status}`);
  return data;
}

/** The host starts a party: the answer is the invite for the friends. */
export async function startParty(passcode: string, video: string): Promise<string> {
  return (await post<{ invite: string }>('/api/party', { passcode, video })).invite;
}

/** Asks for the first token with an invite. */
export async function join(invite: string, name: string): Promise<Session> {
  const r = await post<{ token: string; identity: string; seat: string; room: string; video: string }>('/api/token', { invite, name });
  return { invite, name, room: r.room, video: r.video, identity: r.identity, seat: r.seat, firstToken: r.token };
}

/** The SDK's getToken: the first token once, then a fresh one for the same seat (reconnects). */
export function tokenSource(session: Session): () => Promise<string> {
  let first = session.firstToken;
  return async () => {
    if (first) {
      const t = first;
      first = undefined;
      return t;
    }
    return (await post<{ token: string }>('/api/token', { invite: session.invite, name: session.name, seat: session.seat })).token;
  };
}

/** The invite in the page's address: #invite=..., which the browser does not send to any server. */
export function inviteFromHash(hash: string): string | null {
  const m = /^#invite=([A-Za-z0-9_.-]+)$/.exec(hash);
  return m ? m[1]! : null;
}
