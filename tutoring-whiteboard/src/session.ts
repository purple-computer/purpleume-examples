// Talks to api/. The API key secret stays on the server; the page holds only
// a token, the lesson link and a "seat" (see api/_lib.js).

export interface Session {
  link: string;
  room: string;
  role: 'tutor' | 'student';
  name: string;
  identity: string;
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

/** The tutor opens a lesson: a link for the tutor and one for the student. */
export function openLesson(passcode: string): Promise<{ tutor: string; student: string }> {
  return post('/api/lesson', { passcode });
}

/** Asks for the first token with a lesson link. Throws with the server's message. */
export async function join(link: string, name: string): Promise<Session> {
  const r = await post<{ token: string; identity: string; seat: string; room: string; role: Session['role'] }>('/api/token', { link, name });
  return { link, name, room: r.room, role: r.role, identity: r.identity, seat: r.seat, firstToken: r.token };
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
    const r = await post<{ token: string }>('/api/token', { link: session.link, name: session.name, seat: session.seat });
    return r.token;
  };
}

/** The lesson link in the page's address: #lesson=..., which the browser does not send to any server. */
export function linkFromHash(hash: string): string | null {
  const m = /^#lesson=([\w.-]+)$/.exec(hash);
  return m ? m[1] : null;
}

export const pageLink = (link: string) => `${location.origin}${location.pathname}#lesson=${link}`;
