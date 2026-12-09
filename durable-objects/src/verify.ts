// Webhook signatures with Web Crypto, as described in /docs/webhooks/:
// Purpleume-Signature is "t=<unix seconds>,v1=<hex>[,v1=<hex>]", and v1 is
// HMAC-SHA256(secret, "<t>.<raw body>"). Two v1 values arrive for 24 hours
// after the secret is rotated, one per secret.

const utf8 = new TextEncoder();
/** A delivery more than 5 minutes away from our clock is refused. */
export const TOLERANCE_SECONDS = 300;

export type WebhookEvent = {
  id: string;
  type: string;
  created: number;
  region: string | null;
  project: string;
  data: Record<string, any>;
};

export class SignatureError extends Error {}

function fromHex(hex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));
}

/**
 * Checks the signature over the raw bytes of the body, then parses them.
 * Read the body with request.arrayBuffer(), never request.json(): the
 * signature covers the exact bytes that were sent.
 */
export async function verifyWebhook(
  rawBody: ArrayBuffer,
  header: string | null,
  secret: string,
  now = Date.now(),
): Promise<WebhookEvent> {
  const parts = (header ?? '').split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const candidates = parts.filter(([k]) => k === 'v1').map(([, v]) => fromHex(v ?? ''));
  if (!t || !/^\d+$/.test(t) || candidates.length === 0) throw new SignatureError('malformed Purpleume-Signature header');
  if (Math.abs(now / 1000 - Number(t)) > TOLERANCE_SECONDS) throw new SignatureError('timestamp too far from now');

  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const signed = new Uint8Array([...utf8.encode(`${t}.`), ...new Uint8Array(rawBody)]);
  let ok = false;
  for (const mac of candidates) {
    // crypto.subtle.verify compares in constant time.
    if (mac && (await crypto.subtle.verify('HMAC', key, mac, signed))) ok = true;
  }
  if (!ok) throw new SignatureError('signature mismatch');

  const event = JSON.parse(new TextDecoder().decode(rawBody)) as WebhookEvent;
  if (!event || typeof event.id !== 'string' || typeof event.type !== 'string') throw new SignatureError('not an event');
  return event;
}

/** Signs a body the way purpleUMe does: for the tests. */
export async function signWebhook(body: string, secret: string, t = Math.floor(Date.now() / 1000)): Promise<string> {
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(`${t}.${body}`)));
  return `t=${t},v1=${[...mac].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}
