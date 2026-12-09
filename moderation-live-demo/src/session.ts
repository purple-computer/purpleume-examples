// Talks to the functions in api/. The API key secret stays on the server; the
// page holds the passcode typed in, two tokens and their seats.

export type Action = 'notify' | 'blur' | 'block';
export const ACTIONS: readonly Action[] = ['notify', 'blur', 'block'];

export interface Panel {
  identity: string;
  seat: string;
  /** The token of the first join, used once. */
  firstToken: string | undefined;
}

export interface Demo {
  room: string;
  passcode: string;
  sender: Panel;
  viewer: Panel;
}

export interface Settings {
  enabled: boolean;
  mode: string;
  failMode: string;
  actions: Record<'sexual' | 'violence' | 'dangerous', string>;
}

export interface Incident {
  id: string;
  at: string;
  identity: string | null;
  source: string | null;
  category: string;
  score: number;
  action: string;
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

type PanelAnswer = { token: string; identity: string; seat: string };
const panel = (p: PanelAnswer): Panel => ({ identity: p.identity, seat: p.seat, firstToken: p.token });

/** The two tokens of the demo room. Throws with the server's message (a wrong passcode, a bad room name). */
export async function start(room: string, passcode: string): Promise<Demo> {
  const r = await post<{ room: string; sender: PanelAnswer; viewer: PanelAnswer }>('/api/token', { room, passcode });
  return { room: r.room, passcode, sender: panel(r.sender), viewer: panel(r.viewer) };
}

/** For one panel's RoomProvider: the first token once, then a fresh one for the same seat (reconnects). */
export function tokenSource(demo: Demo, which: 'sender' | 'viewer'): () => Promise<string> {
  let first = demo[which].firstToken;
  return async () => {
    if (first) {
      const t = first;
      first = undefined;
      return t;
    }
    const r = await post<{ token: string }>('/api/token', { room: demo.room, passcode: demo.passcode, seat: demo[which].seat });
    return r.token;
  };
}

/** The project's moderation settings, or set one action for every category. */
export async function settings(demo: Demo, action?: Action): Promise<Settings> {
  return (await post<{ settings: Settings }>('/api/settings', { passcode: demo.passcode, action })).settings;
}

/** The demo room's recent incidents, newest first. */
export async function incidents(demo: Demo): Promise<Incident[]> {
  return (await post<{ incidents: Incident[] }>('/api/incidents', { passcode: demo.passcode, room: demo.room })).incidents;
}

/** The one action of every category, or 'mixed' when they differ. */
export function currentAction(s: Settings | null): Action | 'mixed' | null {
  if (!s) return null;
  const set = new Set(Object.values(s.actions));
  return set.size === 1 ? ([...set][0] as Action) : 'mixed';
}
