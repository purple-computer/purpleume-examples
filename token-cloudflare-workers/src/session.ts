// A stand-in for your sign-in: a cookie that says who the visitor is and
// which room they signed in to, with an HMAC so the browser cannot change it.
// The HMAC key is derived from the API key secret, so this example needs no
// second secret; in your application, use your own session.

const utf8 = new TextEncoder();
export const COOKIE = 'session';
export const SESSION_SECONDS = 8 * 3600;

export type Session = { identity: string; name: string; room: string; exp: number };

async function key(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const derived = await crypto.subtle.sign('HMAC', material, utf8.encode('token-cloudflare-workers session v1'));
  return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function toB64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function sealSession(secret: string, s: Session): Promise<string> {
  const body = toB64url(utf8.encode(JSON.stringify(s)));
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), utf8.encode(body)));
  return `${body}.${toB64url(mac)}`;
}

export async function openSession(secret: string, value: string | undefined, now = Date.now()): Promise<Session | null> {
  if (!value) return null;
  const [body, mac, extra] = value.split('.');
  if (!body || !mac || extra !== undefined) return null;
  try {
    // crypto.subtle.verify compares in constant time.
    const ok = await crypto.subtle.verify('HMAC', await key(secret), fromB64url(mac), utf8.encode(body));
    if (!ok) return null;
    const s = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Session;
    return typeof s.exp === 'number' && s.exp * 1000 > now ? s : null;
  } catch {
    return null;
  }
}

export function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

/** Compares two strings in constant time, whatever their lengths. */
export async function samePasscode(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([given, expected].map((s) => crypto.subtle.digest('SHA-256', utf8.encode(s))));
  const x = new Uint8Array(a!);
  const y = new Uint8Array(b!);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}
