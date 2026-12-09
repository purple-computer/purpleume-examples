// Small helpers shared by the function in api/. Server-side only.

/** A missing or wrong setting. Answered with a 500 that says what to set. */
export class ConfigError extends Error {}

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}
