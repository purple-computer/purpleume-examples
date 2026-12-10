// The telehealth server's routes for patients, as the app calls them. The
// server is the one of the telehealth example (../telehealth), unchanged:
// check-in keeps the patient's identity, with the visit and the name, in a
// signed cookie, which React Native keeps for each address and sends back
// like a browser. The clinic stays on the server's web page.
//
// This file imports nothing from React Native, so the tests run it in Node.

export type VisitStatus = 'open' | 'waiting' | 'admitted' | 'ended';

export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

type Fetch = (
  url: string,
  init: { method: 'GET' | 'POST'; credentials: 'include'; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** A request that hangs must not hang the waiting room. */
const TIMEOUT_MS = 10_000;

export class VisitServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    // AbortController and a timer: works in React Native and in Node.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    let res: Awaited<ReturnType<Fetch>>;
    let data: Record<string, unknown>;
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        method,
        // Sends the patient cookie and keeps the one check-in sets. React
        // Native's default too; written out because the app depends on it.
        credentials: 'include',
        headers: method === 'POST' ? { 'content-type': 'application/json', accept: 'application/json' } : { accept: 'application/json' },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        signal: abort.signal,
      });
      data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new ServerError(typeof data.error === 'string' ? data.error : `The server answered ${res.status}.`, res.status);
    return data;
  }

  /** The patient arrives in the waiting room. The first patient to check in owns the visit. */
  async checkIn(visit: string, name: string): Promise<VisitStatus> {
    return (await this.call('POST', `/api/visits/${visit}/check-in`, { name })).status as VisitStatus;
  }

  /** Asked every few seconds by the waiting room. */
  async status(visit: string): Promise<VisitStatus> {
    return (await this.call('GET', `/api/visits/${visit}/status`)).status as VisitStatus;
  }

  /** The patient's token, only after the clinician pressed Admit. Also the SDK's getToken. */
  async token(visit: string): Promise<string> {
    const data = await this.call('POST', `/api/visits/${visit}/token`);
    if (typeof data.token !== 'string') throw new ServerError('The server sent no token.', 500);
    return data.token;
  }
}

/** A visit id as the server makes them: 24 hex digits. */
export const VISIT_ID = /^[0-9a-f]{24}$/;

/**
 * The visit id in what the patient pasted: the id, the clinic's link
 * (`https://.../visit/<id>`) or the app's link (`telehealth://visit/<id>`).
 */
export function visitIdFrom(input: string): string | null {
  const m = input.trim().match(/(?:^|\/visit\/)([0-9a-f]{24})(?:[/?#]|$)/);
  return m ? m[1] : null;
}
