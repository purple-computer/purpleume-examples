// Talks to /api/token and /api/eject. The API key secret stays on the
// server; the page holds a token, a "seat" (see api/_lib.js) and, for the
// owner, a proof that the eject route checks.

export interface Session {
  room: string;
  name: string;
  identity: string;
  seat: string;
  /** Was: is_owner in the meeting token. */
  owner: boolean;
  ownerProof: string | undefined;
  passcode: string | undefined;
  /** Was: start_video_off and start_audio_off in the meeting token. */
  join: { video: boolean; audio: boolean };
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

interface TokenAnswer {
  token: string;
  identity: string;
  seat: string;
  owner: boolean;
  ownerProof?: string;
  join: { video: boolean; audio: boolean };
}

/** Asks for the first token. Throws with the server's message. */
export async function join(room: string, name: string, opts: { cameraOff?: boolean; passcode?: string } = {}): Promise<Session> {
  const r = await post<TokenAnswer>('/api/token', { room, name, cameraOff: opts.cameraOff === true, passcode: opts.passcode });
  return { room, name, identity: r.identity, seat: r.seat, owner: r.owner, ownerProof: r.ownerProof, passcode: opts.passcode, join: r.join, firstToken: r.token };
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
    const { room, name, passcode, seat } = session;
    return (await post<TokenAnswer>('/api/token', { room, name, passcode, seat })).token;
  };
}

/** Was: callObject.updateParticipant(sessionId, { eject: true }) on the owner's page. */
export async function eject(session: Session, target: string): Promise<void> {
  await post('/api/eject', { room: session.room, identity: session.identity, ownerProof: session.ownerProof, target });
}

/** Was: the Daily room URL. Now a link to your own page, which asks for the name and mints the token. */
export function inviteLink(room: string, origin = location.origin): string {
  return `${origin}/?room=${encodeURIComponent(room)}`;
}
