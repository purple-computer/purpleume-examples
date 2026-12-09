// Talks to the functions in api/. The API key secret stays on the server;
// the page holds a token and a "seat" (see api/_lib.js).

export interface Session {
  role: 'agent' | 'customer';
  room: string;
  ticket: string;
  name: string;
  identity: string;
  seat: string;
  /** The agent's: the code to read to the customer. */
  code?: string;
  /** The customer's: who helps them. */
  agentName?: string;
  /** The agent's passcode, for the ticket notes. Kept in memory only. */
  passcode?: string;
  /** The token of the first join, used once. */
  firstToken: string | undefined;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

type Answer = { room: string; ticket: string; identity: string; seat: string; token: string; code?: string; agentName?: string };

/** The agent opens a session for a ticket. */
export async function openSession(passcode: string, ticket: string, name: string): Promise<Session> {
  const r = await post<Answer>('/api/session', { passcode, ticket, name });
  return { role: 'agent', room: r.room, ticket: r.ticket, name, identity: r.identity, seat: r.seat, code: r.code, passcode, firstToken: r.token };
}

/** The customer types the code. */
export async function joinWithCode(code: string, name: string): Promise<Session> {
  const r = await post<Answer>('/api/join', { code, name });
  return { role: 'customer', room: r.room, ticket: r.ticket, name, identity: r.identity, seat: r.seat, agentName: r.agentName, firstToken: r.token };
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
    return (await post<{ token: string }>('/api/token', { room: session.room, seat: session.seat, name: session.name })).token;
  };
}

export interface Note {
  at: string;
  text: string;
}

/** The notes the webhook wrote on the ticket. */
export async function ticketNotes(session: Session): Promise<Note[]> {
  return (await post<{ notes: Note[] }>('/api/notes', { passcode: session.passcode, ticket: session.ticket })).notes;
}
