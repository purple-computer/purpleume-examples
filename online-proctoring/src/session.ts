// Talks to the functions in api/. The API key secret stays on the server;
// the page holds only a token and a "seat" (see api/_lib.js).

export interface Session {
  exam: string;
  name: string;
  identity: string;
  proctor: boolean;
  seat: string;
  /** The token of the first join, used once. */
  firstToken: string | undefined;
}

export interface Question {
  id: string;
  text: string;
  choices: string[];
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { status: res.status });
  return data as T;
}

/** Asks for the first token. Throws with the server's message. */
export async function join(exam: string, name: string, passcode: string): Promise<Session> {
  const r = await post<{ token: string; identity: string; seat: string; proctor: boolean }>('/api/token', { exam, name, passcode });
  return { exam: exam.trim().toLowerCase(), name, identity: r.identity, proctor: r.proctor, seat: r.seat, firstToken: r.token };
}

/**
 * The questions, once the server sees camera, microphone and screen in the
 * room. Right after publishing, the REST API can lag a moment behind the
 * page, so a 409 is asked again a few times, a second apart.
 */
export async function startExam(session: Session, tries = 4): Promise<Question[]> {
  for (let i = 1; ; i++) {
    try {
      return (await post<{ questions: Question[] }>('/api/start', { exam: session.exam, seat: session.seat })).questions;
    } catch (err) {
      if ((err as { status?: number }).status !== 409 || i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

/** The proctor ends a candidate's attempt (see api/remove.js). */
export async function removeCandidate(session: Session, identity: string, reason: string): Promise<void> {
  await post('/api/remove', { exam: session.exam, seat: session.seat, identity, reason });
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
    const r = await post<{ token: string }>('/api/token', { exam: session.exam, name: session.name, seat: session.seat });
    return r.token;
  };
}
