// purpleUMe connection tokens without an SDK, two ways:
// - signed here with Web Crypto (Ed25519), following /docs/concepts/;
// - fetched from POST /v1/tokens with the API key secret as a Bearer token.

// pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
const SECRET_RE = /^pum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}$/;
export const ROOM_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
export const IDENTITY_RE = /^[A-Za-z0-9_.:@-]{1,128}$/;
// A raw 32-byte Ed25519 seed becomes a PKCS#8 key with this prefix (RFC 8410).
const PKCS8_PREFIX = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];
export const API_BASE = 'https://api.purpleume.com';

const utf8 = new TextEncoder();

export type Grants = { publish?: boolean; subscribe?: boolean; sources?: string[]; message?: boolean };

export type Claims = {
  iss?: string;
  aud?: string;
  sub: string;
  jti: string;
  iat: number;
  nbf: number;
  exp: number;
  room: string;
  region: string;
  name?: string;
  metadata?: string;
  grants?: Grants;
  moderation?: boolean;
  maxResolution?: string;
  moderationMode?: string;
};

export type MintOptions = {
  room: string;
  identity: string;
  ttl: number;
  name?: string;
  grants?: Grants;
  maxResolution?: string;
};

export function keyIdFromSecret(secret: string): string {
  const m = SECRET_RE.exec(secret ?? '');
  if (!m) throw new Error('PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)');
  return `key_${m[1]}`;
}

async function hmacSha256(key: Uint8Array<ArrayBuffer>, message: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, utf8.encode(message)));
}

/** HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1"): the Ed25519 seed. */
export async function signingSeed(secret: string): Promise<Uint8Array<ArrayBuffer>> {
  const material = await hmacSha256(utf8.encode(secret), 'rtc-token-v1');
  return hmacSha256(material, 'rtc-token-ed25519-v1');
}

// The imported key is kept for the next request. On Deno Deploy an isolate
// may be thrown away at any time: nothing relies on it being there.
let cached: { secret: string; keyId: string; key: CryptoKey } | undefined;

async function signingKey(secret: string): Promise<{ keyId: string; key: CryptoKey }> {
  if (cached?.secret === secret) return cached;
  const keyId = keyIdFromSecret(secret);
  const pkcs8 = new Uint8Array([...PKCS8_PREFIX, ...(await signingSeed(secret))]);
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, false, ['sign']);
  cached = { secret, keyId, key };
  return cached;
}

// The JSON is written by hand so that the token is byte for byte what the
// purpleUMe SDKs make (member order and escaping); the tests compare it with
// their test vectors. JSON.stringify would also give a valid token.
export function jsonString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\r') out += '\\r';
    else if (c < 0x20 || c === 0x2028 || c === 0x2029) out += `\\u${c.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

/** Members in this order, the optional ones only when set. */
export function payloadJson(c: Claims): string {
  const parts = [
    `"iss":${jsonString(c.iss!)}`,
    `"aud":${jsonString(c.aud!)}`,
    `"sub":${jsonString(c.sub)}`,
    `"jti":${jsonString(c.jti)}`,
    `"iat":${c.iat}`,
    `"nbf":${c.nbf}`,
    `"exp":${c.exp}`,
    `"room":${jsonString(c.room)}`,
    `"region":${jsonString(c.region)}`,
  ];
  if (c.name) parts.push(`"name":${jsonString(c.name)}`);
  if (c.metadata) parts.push(`"metadata":${jsonString(c.metadata)}`);
  if (c.grants) {
    const g: string[] = [];
    if (typeof c.grants.publish === 'boolean') g.push(`"publish":${c.grants.publish}`);
    if (typeof c.grants.subscribe === 'boolean') g.push(`"subscribe":${c.grants.subscribe}`);
    // An empty list is kept: it means nothing may be published.
    if (Array.isArray(c.grants.sources)) g.push(`"sources":[${c.grants.sources.map(jsonString).join(',')}]`);
    if (typeof c.grants.message === 'boolean') g.push(`"message":${c.grants.message}`);
    parts.push(`"grants":{${g.join(',')}}`);
  }
  if (typeof c.moderation === 'boolean') parts.push(`"moderation":${c.moderation}`);
  if (c.maxResolution) parts.push(`"maxResolution":${jsonString(c.maxResolution)}`);
  if (c.moderationMode) parts.push(`"moderationMode":${jsonString(c.moderationMode)}`);
  return `{${parts.join(',')}}`;
}

export function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** base64url(header).base64url(payload).base64url(Ed25519 signature) */
export async function signClaims(secret: string, claims: Claims): Promise<string> {
  const { keyId, key } = await signingKey(secret);
  const header = `{"alg":"EdDSA","typ":"JWT","kid":${jsonString(keyId)}}`;
  const input = `${b64url(utf8.encode(header))}.${b64url(utf8.encode(payloadJson({ ...claims, iss: keyId, aud: 'rtc' })))}`;
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, utf8.encode(input)));
  return `${input}.${b64url(signature)}`;
}

function checkOptions(o: MintOptions): void {
  if (!ROOM_RE.test(o.room)) throw new Error('room must be 1-128 characters of A-Z a-z 0-9 _ . : -');
  if (!IDENTITY_RE.test(o.identity)) throw new Error('identity must be 1-128 characters of A-Z a-z 0-9 _ . : @ -');
  if (!Number.isInteger(o.ttl) || o.ttl < 60 || o.ttl > 86400) throw new Error('ttl must be 60 to 86400 seconds');
}

/** Signs the token here: a few milliseconds of CPU, no network call. */
// purpleume:excerpt start
export async function mintLocally(secret: string, o: MintOptions, now = Date.now()): Promise<string> {
  checkOptions(o);
  const iat = Math.floor(now / 1000);
  return await signClaims(secret, {
    sub: o.identity,
    jti: b64url(crypto.getRandomValues(new Uint8Array(16))),
    iat,
    nbf: iat,
    exp: iat + o.ttl,
    room: o.room,
    region: 'global', // purpleUMe places the room
    name: o.name,
    grants: o.grants,
    maxResolution: o.maxResolution,
  });
}

/** Asks purpleUMe for the token: one request, no signing code here. */
export async function mintWithRest(secret: string, o: MintOptions): Promise<string> {
  checkOptions(o);
  const res = await fetch(`${API_BASE}/v1/tokens`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      room: o.room,
      identity: o.identity,
      ttl: o.ttl,
      name: o.name,
      grants: o.grants,
      maxResolution: o.maxResolution,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string; error?: { code?: string } };
  if (res.status !== 201 || typeof body.token !== 'string') {
    throw new RestError(res.status, body.error?.code ?? 'unknown');
  }
  return body.token;
}
// purpleume:excerpt end

export class RestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`POST /v1/tokens answered ${status}: ${code}`);
  }
}
