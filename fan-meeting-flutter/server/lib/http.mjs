// Small helpers shared by the routes.

/** A missing or wrong setting: answered as a 500 that says what to set. */
export class ConfigError extends Error {}

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** The JSON body, or {} when there is none or it is not JSON. */
export async function readJson(request) {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : {};
  } catch {
    return {};
  }
}

/** The value of `Authorization: Bearer <value>`, or "". */
export function bearer(request) {
  const auth = request.headers.get('authorization') ?? '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

/** Text typed by a person: no control characters, trimmed, at most `max` characters. */
export function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, max) : '';
}

/** The client's address as the hosting platform reports it ("" on your computer). */
export function clientIp(request) {
  const forwarded = request.headers.get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0].trim() : '';
}
