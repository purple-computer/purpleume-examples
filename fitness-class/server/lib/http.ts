import { createHash, timingSafeEqual } from 'node:crypto';

import { ConfigError } from './errors.js';

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Turns a missing setting into a 500 that says what to do. */
export async function handle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    console.error(err);
    return json({ error: 'internal error' }, 500);
  }
}

/** Reads a JSON body, or {} when it is not JSON. */
export async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The value of `Authorization: Bearer <value>`, or ''. */
export function bearer(request: Request): string {
  const auth = request.headers.get('authorization') ?? '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

/** The passcode in the environment variable `name`; at least 12 characters. */
function passcode(name: string): string {
  const value = process.env[name] ?? '';
  if (value.length < 12) throw new ConfigError(`Set ${name} to at least 12 characters (see .env.example).`);
  return value;
}

/** Compares in constant time, so the time taken says nothing about how much matched. */
export function samePasscode(given: unknown, name: string): boolean {
  const expected = passcode(name);
  if (typeof given !== 'string' || !given) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** A display name: without control characters, spaces collapsed, at most 40 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return [...value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 40).join('').trim();
}

/**
 * Counts attempts per key in a fixed window, in this process's memory. On
 * Vercel each instance counts on its own: it slows down guessing, and the
 * passcodes' length does the rest.
 */
const attempts = new Map<string, { count: number; until: number }>();
export function tooMany(key: string, limit: number, windowSeconds: number, now = Date.now()): boolean {
  const a = attempts.get(key);
  if (!a || a.until <= now) {
    if (attempts.size > 10_000) attempts.clear();
    attempts.set(key, { count: 1, until: now + windowSeconds * 1000 });
    return false;
  }
  a.count++;
  return a.count > limit;
}

/** The client's address as the platform in front reports it, or '' without one. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0].trim() : (request.headers.get('x-real-ip')?.trim() ?? '');
}
