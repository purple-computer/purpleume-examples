// The visitor's identity, in a cookie with an HMAC so the browser cannot pick
// someone else's. Random chat has no accounts; in your application, use your
// sign-in instead. The HMAC key is derived from the API key secret, so the
// example needs no second secret.

const utf8 = new TextEncoder();

async function key(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const derived = await crypto.subtle.sign('HMAC', material, utf8.encode('durable-objects visitor v1'));
  return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function sealVisitor(secret: string, identity: string): Promise<string> {
  return `${identity}.${hex(await crypto.subtle.sign('HMAC', await key(secret), utf8.encode(identity)))}`;
}

/** The identity in the cookie, or null when it is missing or was changed. */
export async function openVisitor(secret: string, value: string | undefined): Promise<string | null> {
  const m = /^(v-[0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(value ?? '');
  if (!m) return null;
  const mac = Uint8Array.from(m[2]!.match(/../g)!, (h) => parseInt(h, 16));
  // crypto.subtle.verify compares in constant time.
  return (await crypto.subtle.verify('HMAC', await key(secret), mac, utf8.encode(m[1]!))) ? m[1]! : null;
}
