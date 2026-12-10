// The telehealth server's patient routes, as the app calls them. The server is
// the one of the telehealth example (../telehealth), unchanged: at check-in it
// makes the patient's identity and keeps it, with the visit, in a signed,
// HTTP-only cookie. React Native keeps cookies for each address on both
// platforms (CookieManager on Android, NSHTTPCookieStorage on iOS) and sends
// them back like a browser, so the app sends only the visit id and a name.
//
// This file imports nothing from React Native, so the tests run it in Node.

/** open: nobody checked in yet; waiting: in the waiting room; admitted: may join; ended. */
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
  init: { method: string; credentials: 'include'; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Each request gives up after ten seconds, so a dead network shows as an error instead of a wait. */
const REQUEST_MS = 10_000;

export class ClinicServer {
  constructor(
    readonly base: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async send(method: 'GET' | 'POST', path: string, payload?: object): Promise<Record<string, unknown>> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REQUEST_MS);
    try {
      // credentials: 'include' sends the cookie and keeps the one the server
      // sets. It is React Native's default too; written out because the app
      // depends on it.
      const res = await this.fetchFn(`${this.base}${path}`, {
        method,
        credentials: 'include',
        headers: payload ? { accept: 'application/json', 'content-type': 'application/json' } : { accept: 'application/json' },
        body: payload ? JSON.stringify(payload) : undefined,
        signal: abort.signal,
      });
      const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
      if (!res.ok) throw new ServerError(typeof body.error === 'string' ? body.error : `The server answered ${res.status}.`, res.status);
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The patient arrives in the waiting room. The first patient to check in owns the visit. */
  async checkIn(visit: string, name: string): Promise<VisitStatus> {
    return (await this.send('POST', `/api/visits/${visit}/check-in`, { name })).status as VisitStatus;
  }

  /** Where the visit is now; the waiting room asks every few seconds. */
  async status(visit: string): Promise<VisitStatus> {
    return (await this.send('GET', `/api/visits/${visit}/status`)).status as VisitStatus;
  }

  /** The patient's token: the server answers only once the clinician has admitted this patient. */
  async token(visit: string): Promise<string> {
    const body = await this.send('POST', `/api/visits/${visit}/token`);
    if (typeof body.token !== 'string') throw new ServerError('The server sent no token.', 500);
    return body.token;
  }
}
