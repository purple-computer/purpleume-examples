// The pages' requests to this application's own Route Handlers. The browser
// never talks to purpleUMe's REST API: the API key secret stays on the server.

export type Answer<T> = { ok: true; body: T } | { ok: false; status: number; error: string };

export async function api<T>(path: string, init?: RequestInit): Promise<Answer<T>> {
  const res = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
  if (res.status === 204) return { ok: true, body: undefined as T };
  const body = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, body };
  const error = body.message ? `${body.error}: ${body.message}` : (body.error ?? `The server answered ${res.status}.`);
  return { ok: false, status: res.status, error };
}

export function time(iso: string | number): string {
  return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
