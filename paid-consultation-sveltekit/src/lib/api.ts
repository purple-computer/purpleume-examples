// Calls the JSON routes from the pages.

/** A route answered with an error: its status and its JSON `error`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(code ?? `The server answered ${status}.`);
  }
}

/** Calls one of the JSON routes and returns its answer, or throws an ApiError. */
export async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, data?.error);
  return data;
}

/** The message of a caught error. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
