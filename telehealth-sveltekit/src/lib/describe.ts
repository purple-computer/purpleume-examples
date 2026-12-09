// A message for a caught error. It reads the SDK's error code without
// importing the SDK, so the pages rendered on the server can use it too.

/** A message for an error of the SDK (by its code) or of a route (its JSON `error`). */
export function describeError(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if ((err as Error | null)?.name === 'PurpleumeError' && typeof code === 'string') {
    if (code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then reload the page.';
    if (code === 'unauthorized' || code === 'invalid_token') return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
    return `${code}: ${(err as Error).message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** Calls one of the JSON routes and returns its answer, or throws its `error`. */
export async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok) throw new Error(data.error ?? data.message ?? `${path}: HTTP ${res.status}`);
  return data;
}
