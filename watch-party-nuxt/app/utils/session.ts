// Talks to server/api. The API key secret stays on the server; the page holds
// only a token, the party's invite and a "seat" (see server/lib/party.ts).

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

/** The route's JSON error, or the HTTP status. */
export function errorOf(err: unknown): string {
  const data = (err as { data?: { error?: string } } | null)?.data;
  if (data?.error) return data.error;
  return err instanceof Error ? err.message : String(err);
}

/** The host starts a party: the answer is the invite for the friends. */
export async function startParty(passcode: string, video: string): Promise<string> {
  const r = await $fetch<{ invite: string }>('/api/party', { method: 'POST', body: { passcode, video } });
  return r.invite;
}

/** Asks for the first token with an invite. */
export async function join(invite: string, name: string): Promise<Session> {
  const r = await $fetch<{ token: string; identity: string; seat: string; room: string; video: string }>('/api/token', { method: 'POST', body: { invite, name } });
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
    const r = await $fetch<{ token: string }>('/api/token', { method: 'POST', body: { invite: session.invite, name: session.name, seat: session.seat } });
    return r.token;
  };
}

/** The invite in the page's address: #invite=..., which the browser does not send to any server. */
export function inviteFromHash(hash: string): string | null {
  const m = /^#invite=([A-Za-z0-9_.-]+)$/.exec(hash);
  return m ? m[1]! : null;
}
