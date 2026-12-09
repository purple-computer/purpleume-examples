// Talks to api/. The API key secret stays on the server. The kiosk holds its
// own device secret; the family page holds a token and a "seat" for its call.

async function post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { status: res.status });
  return data as T;
}

// The kiosk -------------------------------------------------------------

export interface Ring {
  callId: string;
  callerName: string;
  secondsLeft: number;
}

/** What the tablet remembers after the first setup (localStorage). */
export interface KioskSettings {
  secret: string;
  name: string;
  autoAnswer: boolean;
}

export function kioskApi(secret: string) {
  const call = <T>(body: unknown) => post<T>('/api/kiosk', body, { authorization: `Bearer ${secret}` });
  return {
    /** "I am on", and the call that is ringing. During a call, its id keeps it alive. */
    poll: (inCall?: string) => call<{ ring: Ring | null }>({ action: 'poll', callId: inCall }),
    answer: (callId: string, name: string) => call<{ token: string; callerName: string }>({ action: 'answer', callId, name }),
    decline: (callId: string) => call<{ state: string }>({ action: 'decline', callId }),
    end: (callId: string) => call<{ state: string }>({ action: 'end', callId }),
  };
}

// The family page -------------------------------------------------------

export interface FamilyCall {
  callId: string;
  seat: string;
  name: string;
  ringSeconds: number;
  /** The token of the first join, used once. */
  firstToken: string | undefined;
}

export type CallState = 'ringing' | 'answered' | 'declined' | 'missed' | 'cancelled' | 'ended' | 'gone';

export const familyApi = {
  online: (passcode: string) => post<{ online: boolean; lastSeen: string | null }>('/api/call', { action: 'online', passcode }),
  async start(passcode: string, name: string): Promise<FamilyCall> {
    const r = await post<{ callId: string; token: string; seat: string; ringSeconds: number }>('/api/call', { action: 'start', passcode, name });
    return { callId: r.callId, seat: r.seat, name, ringSeconds: r.ringSeconds, firstToken: r.token };
  },
  status: (c: FamilyCall) => post<{ state: CallState }>('/api/call', { action: 'status', callId: c.callId, seat: c.seat }).then((r) => r.state),
  cancel: (c: FamilyCall) => post<{ state: string }>('/api/call', { action: 'cancel', callId: c.callId, seat: c.seat }),
  /** For RoomProvider: the first token once, then a fresh one for the same call (reconnects). */
  tokenSource(c: FamilyCall): () => Promise<string> {
    let first = c.firstToken;
    return async () => {
      if (first) {
        const t = first;
        first = undefined;
        return t;
      }
      return (await post<{ token: string }>('/api/call', { action: 'token', callId: c.callId, seat: c.seat })).token;
    };
  },
};
