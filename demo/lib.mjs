// Pure helpers of the demo host (tested in test/).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SID = /^[a-z0-9]{12}$/;
const HOST = /^([a-z0-9][a-z0-9-]*?)-demo(-b)?$/;

/** Splits "<app>-demo[-b].<domain>" into its parts; null for anything else. */
export function parseHost(host, domain) {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
  if (!h.endsWith('.' + domain)) return null;
  const m = HOST.exec(h.slice(0, -domain.length - 1));
  return m ? { app: m[1], side: m[2] ? 'b' : 'a' } : null;
}

/** The language of the host's own pages: ?lang= of the Example page, or the browser's first. */
export function langOf(req) {
  const asked = new URL(req.url, 'http://x').searchParams.get('lang') || String(req.headers['accept-language'] || '');
  return /^ja\b/i.test(asked) ? 'ja' : 'en';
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

/** One address for the limits: an IPv6 subscriber has a whole /64. */
export function addressKey(ip) {
  const s = String(ip || '').toLowerCase().replace(/%.*$/, '');
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) return v4[1];
  if (!s.includes(':')) return s;
  const [a, b] = s.split('::');
  const head = a ? a.split(':') : [];
  const tail = b ? b.split(':') : [];
  const all = s.includes('::') ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/*
 * The check before a demo starts. The page gets a signed question, its
 * browser calculates for about a second (solve.js), and the gate checks the
 * answer with a few hashes. A question is good for two minutes, for one start,
 * one sample and one address. Nothing is kept but the questions already used.
 */
export const WORK = { parts: 16, bits: 17 };
export class Work {
  constructor(secret, { parts, bits } = WORK, now = () => Date.now()) {
    Object.assign(this, { secret, parts, bits, now, used: new Map() });
  }
  sign(text, who) {
    return createHmac('sha256', this.secret).update(`${text}|${who}`).digest('hex');
  }
  ask(who) {
    const text = `${this.now() + 120000}.${randomBytes(12).toString('hex')}`;
    const question = `${text}.${this.sign(text, who)}`;
    return { question, seed: createHash('sha256').update(question).digest('hex'), parts: this.parts, bits: this.bits };
  }
  check(question, answer, who) {
    const m = /^(\d{13}\.[0-9a-f]{24})\.([0-9a-f]{64})$/.exec(question || '');
    if (!m) return false;
    const now = this.now();
    const until = Number(m[1].slice(0, 13));
    if (until < now || until > now + 120000) return false;
    if (!timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(this.sign(m[1], who), 'hex'))) return false;
    const n = String(answer || '').split('.').map(Number);
    if (n.length !== this.parts || !n.every((x) => Number.isInteger(x) && x >= 0 && x < 2 ** 32)) return false;
    const b = Buffer.alloc(40);
    createHash('sha256').update(question).digest().copy(b);
    for (let i = 0; i < n.length; i++) {
      b.writeUInt32BE(i, 32);
      b.writeUInt32BE(n[i], 36);
      if (createHash('sha256').update(b).digest().readUInt32BE(0) >= 2 ** (32 - this.bits)) return false;
    }
    if (this.used.has(question)) return false;
    for (const [q, t] of this.used) if (t < now) this.used.delete(q);
    this.used.set(question, until);
    return true;
  }
}

/**
 * Which demos are full, and for how many seconds at least.
 * live: the running sessions { app, endsAt }; max: { all, ai, pool }.
 */
export function waits(live, apps, max, now = Date.now()) {
  // A session that is still starting has no end yet.
  const left = (list, n) => (list.length < n ? 0 : Math.max(1, Math.round((Math.min(now + 300000, ...list.map((v) => v.endsAt)) - now) / 1000)));
  const of = (k) => live.filter((v) => apps[v.app]?.[k]);
  const all = left(live, max.all);
  const ai = left(of('ai'), max.ai);
  const pool = left(of('pool'), max.pool);
  return (a) => Math.max(all, a.ai ? ai : 0, a.pool ? pool : 0);
}
