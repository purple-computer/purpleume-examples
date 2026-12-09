// Signs a purpleUMe connection token with node:crypto only.
// The same steps, in the same order, are in every folder of this example.
import { createHmac, createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto';

// pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
const SECRET_RE = /^pum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}$/;
const ROOM_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const IDENTITY_RE = /^[A-Za-z0-9_.:@-]{1,128}$/;
// A raw 32-byte Ed25519 seed becomes a key that node:crypto accepts once it is
// wrapped in this PKCS#8 prefix (RFC 8410).
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/** Step 1: the API key id, which goes in the header (kid) and in iss. */
export function keyIdFromSecret(secret) {
  const m = SECRET_RE.exec(secret ?? '');
  if (!m) throw new Error('PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)');
  return `key_${m[1]}`;
}

/** Step 2: HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1") is the seed. */
export function keyMaterial(secret) {
  return createHmac('sha256', Buffer.from(secret, 'utf8')).update('rtc-token-v1').digest();
}

export function signingSeed(secret) {
  return createHmac('sha256', keyMaterial(secret)).update('rtc-token-ed25519-v1').digest();
}

function privateKey(secret) {
  return createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, signingSeed(secret)]), format: 'der', type: 'pkcs8' });
}

/** The public key the media servers hold, base64url. Only for comparing with the test vectors. */
export function publicKey(secret) {
  return createPublicKey(privateKey(secret)).export({ format: 'jwk' }).x;
}

// Step 3: JSON written by hand, so that the bytes are the same in every language.
// Strings: " and \ escaped, \b \t \n \f \r, other control characters and U+2028, U+2029
// as a backslash, u and 4 lowercase hex digits, everything else as it is (UTF-8).
export function jsonString(s) {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0);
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

/**
 * The payload, members in this order, optional ones only when set:
 * iss aud sub jti iat nbf exp room region name metadata
 * grants{publish subscribe sources message} moderation maxResolution moderationMode
 */
export function payloadJson(c) {
  const parts = [
    `"iss":${jsonString(c.iss)}`,
    `"aud":${jsonString(c.aud)}`,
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
    const g = [];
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

export function headerJson(keyId) {
  return `{"alg":"EdDSA","typ":"JWT","kid":${jsonString(keyId)}}`;
}

const b64url = (s) => Buffer.from(s).toString('base64url');

// purpleume:excerpt start
/** Step 4: base64url(header).base64url(payload), signed with Ed25519. */
export function signClaims(secret, claims) {
  const keyId = keyIdFromSecret(secret);
  const input = `${b64url(headerJson(keyId))}.${b64url(payloadJson({ ...claims, iss: keyId, aud: 'rtc' }))}`;
  return `${input}.${sign(null, Buffer.from(input), privateKey(secret)).toString('base64url')}`;
}

/** A token for one participant in one room, valid for ttl seconds (60 to 86400). */
export function mintToken(secret, { room, identity, ttl = 600, region = 'global', name, metadata, grants, maxResolution, now = Date.now() }) {
  if (!ROOM_RE.test(room ?? '')) throw new Error('room must be 1-128 characters of A-Z a-z 0-9 _ . : -');
  if (!IDENTITY_RE.test(identity ?? '')) throw new Error('identity must be 1-128 characters of A-Z a-z 0-9 _ . : @ -');
  if (!Number.isInteger(ttl) || ttl < 60 || ttl > 86400) throw new Error('ttl must be 60 to 86400 seconds');
  const iat = Math.floor(now / 1000);
  return signClaims(secret, {
    sub: identity,
    jti: randomBytes(16).toString('hex'),
    iat,
    nbf: iat,
    exp: iat + ttl,
    room,
    region,
    name,
    metadata,
    grants,
    maxResolution,
  });
}
// purpleume:excerpt end
