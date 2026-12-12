// Pure helpers of the demo host (tested in test/).
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SID = /^[a-z0-9]{12}$/;
const HOST = /^([a-z0-9][a-z0-9-]*?)-demo(-b)?$/;

/** Splits "<app>-demo[-b].<domain>" into its parts; null for anything else. */
export function parseHost(host, domain) {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
  if (!h.endsWith('.' + domain)) return null;
  const m = HOST.exec(h.slice(0, -domain.length - 1));
  return m ? { app: m[1], side: m[2] ? 'b' : 'a' } : null;
}

export const SID_COOKIE = '__Host-demo-sid';

/** The value of a cookie in a Cookie header. */
export function cookie(header, name) {
  for (const c of String(header || '').split('; ')) if (c.startsWith(name + '=')) return c.slice(name.length + 1);
  return '';
}

/*
 * Every session of a sample has the same host name, so its cookies carry the
 * session id in the browser: a new session starts signed out. Only these
 * cookies reach the sample, never others of the domain.
 */
// Read by scripts of Django, Laravel and Spring samples under their own names.
const PLAIN = /^(csrftoken|XSRF-TOKEN)=/;
const mark = (sid) => `demo.${sid}.`;

/** The Cookie header for the sample. */
export function cookiesIn(header, sid) {
  return String(header || '').split('; ').filter((c) => PLAIN.test(c) || c.startsWith(mark(sid))).map((c) => (PLAIN.test(c) ? c : c.slice(mark(sid).length))).join('; ');
}

/** The Set-Cookie headers for the browser: marked, without Domain, gone with the session. */
export function cookiesOut(list, sid) {
  return (list || []).map((c) => {
    const [pair, ...attrs] = c.split(/;\s*/);
    const expired = attrs.some((a) => /^max-age=(0|-)/i.test(a) || (/^expires=/i.test(a) && Date.parse(a.slice(8)) < Date.now()));
    const keep = attrs.filter((a) => /^(path|httponly|secure|samesite)\b/i.test(a));
    return [(PLAIN.test(pair) ? '' : mark(sid)) + pair, ...keep, `Max-Age=${expired ? 0 : 3600}`].join('; ');
  });
}

/** Fills {sid} and {origin} in an app's environment. */
export function fillEnv(env, vars) {
  return Object.fromEntries(
    Object.entries(env || {}).map(([k, v]) => [k, String(v).replace(/\{([a-z0-9]+)\}/g, (all, n) => vars[n] ?? all)]),
  );
}

/** A token bucket per key, with old keys forgotten. */
export class Limiter {
  constructor(rate, burst, now = () => Date.now()) {
    Object.assign(this, { rate, burst, now, m: new Map() });
  }
  take(key, n = 1) {
    const t = this.now();
    if (this.m.size > 20000) for (const [k, v] of this.m) if (t - v.t > (this.burst / this.rate) * 1000) this.m.delete(k);
    const b = this.m.get(key) || { n: this.burst, t };
    b.n = Math.min(this.burst, b.n + ((t - b.t) / 1000) * this.rate);
    b.t = t;
    const ok = b.n >= n;
    if (ok) b.n -= n;
    this.m.set(key, b);
    return ok;
  }
}

/** Checks a purpleUMe webhook signature ("t=<unix>,v1=<hex>", up to two v1). */
export function verifyWebhook(body, header, secret, now = Date.now()) {
  const parts = String(header || '').split(',').map((p) => p.trim().split('='));
  const t = Number(parts.find((p) => p[0] === 't')?.[1]);
  if (!t || Math.abs(now / 1000 - t) > 300) return false;
  const want = createHmac('sha256', secret).update(`${t}.`).update(body).digest();
  return parts.some(([k, v]) => {
    if (k !== 'v1' || !/^[0-9a-f]{64}$/.test(v || '')) return false;
    return timingSafeEqual(Buffer.from(v, 'hex'), want);
  });
}

/** Rooms to close and the participant minutes of one poll. */
export function review(rooms, { now, maxAgeMs, elapsedMs }) {
  let minutes = 0;
  const close = [];
  for (const r of rooms) {
    minutes += (Number(r.participantCount) || 0) * (elapsedMs / 60000);
    if (now - Date.parse(r.createdAt) >= maxAgeMs) close.push(r);
  }
  return { minutes, close };
}
