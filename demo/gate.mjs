// The only entrance of the demo host. Cloudflare Tunnel sends every request
// here; the gate starts a visitor's own container on the first page request
// and proxies to it until the session ends.
//
//   <app>-demo.<domain>      the sample, first person; a cookie holds the session
//   <app>-demo-b.<domain>    the second person, with other cookies
//   play<n>-demo[-b].<domain>  several samples on one name; the sample is in the cookie
//   status-demo.<domain>     what can be started now (read by the Example pages)
//   hooks-demo.<domain>      purpleUMe webhooks, passed on to the running sessions
//
//   /__demo/start            a new session, after a small calculation of the browser (start.js)
//   /__demo/join?sid=&to=    into a running session (the second frame, another device)
//   /__demo/guest            a plain page for the second frame: it plays the camera or the
//                            other person that the sample expects in its room ("guest")
//   /__demo/live             POST: the call is connected, the minutes count from here
//   /__demo/end              POST: the session is over
import { apps, hostOf, isShared } from './run.mjs';
import http from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Limiter, SID, SID_COOKIE, Work, addressKey, cookie, cookiesIn, cookiesOut, langOf, parseHost, verifyWebhook, waits } from './lib.mjs';
import { Payments } from './stripe.mjs';

// The webhook secret of every project, and the project it belongs to.
const POOL = JSON.parse(process.env.DEMO_POOL_HOOKS || '[]');

const DOMAIN = process.env.DEMO_DOMAIN || 'purpleume.com';
const SOCKET = process.env.LAUNCHER_SOCKET || '/run/demo/launcher.sock';
const STATE = process.env.DEMO_STATE || '/run/demo-keeper/state.json';
const SITES = (process.env.DEMO_SITES || 'https://purpleume.com').split(',');
const PREVIEW_KEY = process.env.DEMO_PREVIEW_KEY || '';
const guestPage = readFileSync(new URL('./guest.html', import.meta.url));
const scripts = Object.fromEntries(['bridge.js', 'start.js', 'solve.js'].map((f) => [`/__demo/${f}`, readFileSync(new URL(`./${f}`, import.meta.url))]));
const live = new Map(); // "<app>--<sid>" -> { ip, port, endsAt, client, starting }
const ended = new Map(); // session -> when it ended
const requests = new Limiter(40, 400);
// Sessions per address (an IPv6 /64 counts as one), and of everyone together.
const starts = new Limiter(20 / 3600, 20);
const startsDay = new Limiter(40 / 86400, 40);
const startsAi = new Limiter(8 / 3600, 8);
const startsAll = new Limiter(30 / 60, 30);
const PER_CLIENT = 3;
const PER_CLIENT_AI = 1;
const MAX = { all: Number(process.env.DEMO_MAX_INSTANCES || 40), ai: Number(process.env.DEMO_MAX_AI || 4), pool: POOL.length };
const work = new Work(randomBytes(32));
const granted = new Map(); // session -> when its visitor passed the check

const sid = () => Array.from({ length: 12 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[randomInt(36)]).join('');
const state = () => {
  try {
    const s = JSON.parse(readFileSync(STATE, 'utf8'));
    // A keeper that stopped writing cannot close rooms, so nothing new starts.
    if (Date.now() - s.at > 60000) return { closed: true, reason: 'maintenance' };
    return s;
  } catch {
    return { closed: true, reason: 'maintenance' };
  }
};

const launcher = (path, v) =>
  new Promise((ok, fail) => {
    const req = http.request({ socketPath: SOCKET, path, method: v ? 'POST' : 'GET', timeout: 45000 }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c)).on('end', () => {
        const j = JSON.parse(s || '{}');
        res.statusCode === 200 ? ok(j) : fail(Object.assign(new Error(j.error), { status: res.statusCode }));
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout'))).on('error', fail).end(v && JSON.stringify(v));
  });

const ANCESTORS = `frame-ancestors 'self' ${SITES.join(' ')}`;
const TEXT = {
  ended: ['This demo session has ended', 'A session lasts a few minutes. Start a new one from the Example page.', 'このデモは終了しました。サンプルのページからもう一度始められます。'],
  busy: ['All demo seats are taken', 'Please try again in a few minutes.', 'デモが混み合っています。数分後にもう一度お試しください。'],
  limit: ['Today’s demo time is used up', 'The demos open again at 00:00 UTC.', '本日のデモの時間を使い切りました。00:00 UTC に再開します。'],
  maintenance: ['The demos are paused', 'The code and the guide on the page still work as usual.', 'デモを一時停止しています。'],
  many: ['Too many demo sessions', 'Please wait a little before you start another one.', '続けて始められる回数を超えました。しばらく待ってからお試しください。'],
  missing: ['No demo here', 'This address has no demo.', 'このアドレスにデモはありません。'],
};
// One language: the one of the Example page (?lang=), or the browser's.
function page(res, status, key) {
  const lang = langOf(res.req);
  const [t, en, ja] = TEXT[key];
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; ${ANCESTORS}`,
  });
  res.end(`<!doctype html><html lang=${lang}><meta charset=utf-8><meta name=viewport content="width=device-width"><title>${lang === 'ja' ? ja : t}</title><style>body{font:16px/1.6 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;margin:0;padding:1.5rem;text-align:center;color:#1c1f2e}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:.25rem 0;color:#4a4f63}</style>${lang === 'ja' ? `<h1>${ja}</h1>` : `<h1>${t}</h1><p>${en}</p>`}${key === 'ended' ? `<p><a href="/__demo/start?lang=${lang}">${lang === 'ja' ? 'もう一度始める' : 'Start again'}</a></p>` : ''}<script src="/__demo/bridge.js" data-state="${key}"></script>`);
}

const address = (req) => String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
const client = (req) => addressKey(address(req));
const isPage = (req) => req.method === 'GET' && /text\/html/.test(req.headers.accept || '');

async function session(req, res, h) {
  const key = `${h.app}--${h.sid}`;
  const have = live.get(key);
  if (have) return have.starting ? have.starting : have;
  if (ended.has(key)) return page(res, 410, 'ended');
  if (!isPage(req)) return void res.writeHead(404, { 'cache-control': 'no-store' }).end();
  // Only someone who passed the check opens a session; a link to a session
  // that is not running opens none.
  if (!granted.has(key)) return h.side === 'b' ? page(res, 410, 'ended') : void res.writeHead(302, { location: `/__demo/start?app=${h.app}`, 'cache-control': 'no-store' }).end();
  const st = state();
  if (st.closed) return page(res, 503, st.reason === 'limit' ? 'limit' : 'maintenance');
  const ip = client(req);
  const tester = hasPreview(req);
  const ai = !!apps[h.app].ai;
  // Someone who starts again has left the last one: it makes room.
  const leave = (list, n) => { if (!tester && list.length >= n) finish(list.sort((a, b) => a.since - b.since)[0].key, true); };
  const mine = () => [...live.values()].filter((v) => v.client === ip);
  if (ai) leave(mine().filter((v) => apps[v.app].ai), PER_CLIENT_AI);
  leave(mine(), PER_CLIENT);
  if (waitOf(h.app)) return page(res, 503, 'busy');
  if (!tester && !(startsDay.take(ip) && starts.take(ip) && (!ai || startsAi.take(ip)))) return page(res, 429, 'many');
  if (!tester && !startsAll.take('all')) return page(res, 503, 'busy');
  granted.delete(key);
  const item = { key, app: h.app, sid: h.sid, client: ip, since: Date.now(), endsAt: Infinity };
  live.set(key, item);
  item.starting = launcher('/start', { app: h.app, sid: h.sid }).then((r) => {
    Object.assign(item, r, { starting: null });
    console.log(JSON.stringify({ at: new Date().toISOString(), start: h.app, ms: Date.now() - item.since, live: live.size }));
    return item;
  });
  try {
    return await item.starting;
  } catch (e) {
    live.delete(key);
    console.error('start', h.app, e.message);
    return page(res, 503, 'busy');
  }
}

const waitOf = (app) => waits([...live.values()], apps, MAX)(apps[app]);

/** The call of a session is connected: its minutes count from now, once. */
function called(s) {
  s.called ||= launcher('/live', { app: s.app, sid: s.sid }).then((r) => {
    s.endsAt = r.endsAt;
    console.log(JSON.stringify({ at: new Date().toISOString(), call: s.app }));
  });
  return s.called;
}

function finish(key, stop) {
  live.delete(key);
  ended.set(key, Date.now());
  const [app, s] = key.split('--');
  if (stop) launcher('/stop', { app, sid: s }).catch(() => {});
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of live) if (now > v.endsAt) finish(k, false);
  for (const [k, t] of ended) if (now - t > 3600000) ended.delete(k);
  for (const [k, t] of granted) if (now - t > 60000) granted.delete(k);
}, 1000).unref();

const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'proxy-authorization', 'proxy-authenticate']);
function upstream(req, s) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && !k.startsWith('cf-') && !k.startsWith('x-forwarded') && k !== 'forwarded' && k !== 'cdn-loop') headers[k] = v;
  headers.cookie = cookiesIn(req.headers.cookie, s.sid);
  if (!headers.cookie) delete headers.cookie;
  headers['x-forwarded-for'] = address(req);
  headers['x-forwarded-proto'] = 'https';
  headers['x-forwarded-host'] = req.headers.host;
  return { host: s.ip, port: s.port, method: req.method, path: req.url, headers };
}

// Not async: it has to be there before the sample opens a camera or a call.
const BRIDGE = '<script src="/__demo/bridge.js"></script>';
function proxy(req, res, s) {
  const o = upstream(req, s);
  const html = isPage(req);
  if (html) o.headers['accept-encoding'] = 'identity';
  const up = http.request(o, (r) => {
    const h = { ...r.headers };
    for (const k of HOP) delete h[k];
    // The samples forbid or ignore framing; here the Example pages may frame them.
    delete h['x-frame-options'];
    delete h['content-security-policy'];
    delete h['permissions-policy'];
    h['content-security-policy'] = ANCESTORS;
    h['x-robots-tag'] = 'noindex';
    h['cache-control'] ||= 'no-store';
    if (h['set-cookie']) h['set-cookie'] = cookiesOut(h['set-cookie'], s.sid);
    const inject = html && /text\/html/.test(h['content-type'] || '') && !h['content-encoding'];
    if (inject) delete h['content-length'];
    res.writeHead(r.statusCode, h);
    if (!inject) return void r.pipe(res);
    let head = '';
    let done = false;
    r.setEncoding('utf8');
    r.on('data', (c) => {
      if (done) return void res.write(c);
      head += c;
      const i = head.search(/<\/head>|<body[\s>]/i);
      if (i < 0 && head.length < 262144) return;
      done = true;
      const at = i < 0 ? head.length : i;
      res.write(head.slice(0, at) + BRIDGE + head.slice(at));
    });
    r.on('end', () => res.end(done ? '' : head + BRIDGE));
  });
  up.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  let size = 0;
  req.on('data', (c) => ((size += c.length) > 8 << 20 ? (up.destroy(), req.destroy()) : 0));
  req.pipe(up);
  res.on('close', () => up.destroy());
}

async function hook(req, res) {
  const hooks = [{ webhook_secret: process.env.PURPLEUME_WEBHOOK_SECRET }, ...POOL].filter((x) => x.webhook_secret);
  if (req.method !== 'POST' || !hooks.length) return res.writeHead(404).end();
  const parts = [];
  let n = 0;
  for await (const c of req) { if ((n += c.length) > 1 << 20) return res.writeHead(413).end(); parts.push(c); }
  const raw = Buffer.concat(parts);
  const from = hooks.find((x) => verifyWebhook(raw, req.headers['purpleume-signature'], x.webhook_secret));
  if (!from) return res.writeHead(400).end();
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => k === 'content-type' || k.startsWith('purpleume-')));
  // A sample ignores the rooms it did not make, so every session of the project gets the event.
  await Promise.all([...live.entries()].map(([k, s]) => {
    const path = apps[k.split('--')[0]]?.webhook;
    if (!path || !s.ip || s.project !== from.project) return null;
    return fetch(`http://${s.ip}:${s.port}${path}`, { method: 'POST', headers, body: raw, signal: AbortSignal.timeout(5000) }).catch(() => {});
  }));
  res.writeHead(200).end();
}

// The page between the button and the sample.
function startPage(req, res, app) {
  const st = state();
  if (st.closed) return page(res, 503, st.reason === 'limit' ? 'limit' : 'maintenance');
  if (waitOf(app)) return page(res, 503, 'busy');
  const w = work.ask(`${app}|${client(req)}`);
  const lang = langOf(req);
  const [title, wait] = lang === 'ja' ? ['デモを始める', 'デモを準備しています…'] : ['Start the demo', 'Preparing your demo...'];
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; worker-src 'self'; ${ANCESTORS}`,
  });
  // The answer of the visitor was refused: the button, not another round.
  const auto = new URL(req.url, 'http://x').searchParams.has('q') ? 0 : 1;
  res.end(`<!doctype html><html lang=${lang}><meta charset=utf-8><meta name=viewport content="width=device-width"><title>${title}</title><style>body{font:16px/1.6 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;margin:0;padding:1.5rem;text-align:center;color:#1c1f2e}button{font:inherit;padding:.7rem 1.5rem;border:0;border-radius:.5rem;background:#5b2bd9;color:#fff;cursor:pointer}p{margin:.25rem 0;color:#4a4f63}[hidden]{display:none}</style><button id=go>${title}</button><div id=status role=status hidden><p>${wait}</p></div><script src="/__demo/start.js" data-app="${app}" data-question="${w.question}" data-seed="${w.seed}" data-parts="${w.parts}" data-bits="${w.bits}" data-auto="${auto}"></script>`);
}

// Our own tests hold the preview key: they may open the demos that are not
// public and are not counted.
const PREVIEW_COOKIE = `__Secure-demo-preview=${PREVIEW_KEY}`;
const hasPreview = (req) => PREVIEW_KEY !== '' && (req.headers.cookie || '').split('; ').includes(PREVIEW_COOKIE);

function previewOk(req, res, app, url) {
  if (hasPreview(req)) return true;
  if (!PREVIEW_KEY || url.searchParams.get('demo-preview') !== PREVIEW_KEY) return !!apps[app].public;
  res.setHeader('set-cookie', [`${PREVIEW_COOKIE}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=86400`]);
  return true;
}

const payments = new Payments({
  secret: process.env.STRIPE_WEBHOOK_SECRET || '',
  sessionOf: (ip) => {
    for (const [key, v] of live) if (v.ip === ip && apps[key.split('--')[0]].stripe) return { key, host: `${hostOf(key.split('--')[0])}-demo${v.poster === 'b' ? '-b' : ''}.${DOMAIN}` };
    return null;
  },
});

async function checkout(req, res, h, token) {
  const key = `${h.app}--${h.sid}`;
  const s = live.get(key);
  const p = payments.find(token, key);
  if (!s?.ip || !p) return page(res, 410, 'ended');
  // The sample does not know which of the two people pays; the page they come from does.
  if (h.side === 'a' && String(req.headers.referer || '').startsWith(`https://${hostOf(h.app)}-demo-b.${DOMAIN}/`)) {
    return res.writeHead(302, { location: `https://${hostOf(h.app)}-demo-b.${DOMAIN}${req.url}` }).end();
  }
  if (req.method === 'POST') {
    // The page comes back on the host the visitor paid from, where their cookies are.
    const to = new URL(await payments.pay(p, s, apps[h.app].stripe));
    return res.writeHead(303, { location: to.pathname + to.search }).end();
  }
  const amount = new Intl.NumberFormat('en', { style: 'currency', currency: p.session.currency }).formatToParts(0).find((x) => x.type === 'fraction') ? p.session.amount_total / 100 : p.session.amount_total;
  const text = new Intl.NumberFormat('en', { style: 'currency', currency: p.session.currency }).format(amount);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; ${ANCESTORS}` });
  res.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>Demo payment</title><style>body{font:16px/1.6 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;margin:0;padding:1.5rem;text-align:center;color:#1c1f2e}button{font:inherit;padding:.6rem 1.4rem;border:0;border-radius:.5rem;background:#1c1f2e;color:#fff;cursor:pointer}p{margin:.5rem 0;color:#4a4f63}</style><h1>${text}</h1><p>This page stands in for Stripe Checkout. No card is needed and nothing is charged.</p><p lang=ja>Stripe の決済画面の代わりです。カードは不要で、請求も発生しません。</p><form method=post><button>Pay in the demo</button></form>`);
}

// Which sample and session a request is for. On a shared name the cookie says
// both, and /__demo/start?app= and /__demo/join?app= choose the sample.
function sessionIn(h, held, url) {
  if (!isShared(h.app)) return { name: h.app, sid: held };
  const i = held.lastIndexOf('.');
  const asked = url && /^\/__demo\/(start|join)$/.test(url.pathname) && url.searchParams.get('app');
  return { name: h.app, app: asked || held.slice(0, Math.max(i, 0)), sid: held.slice(i + 1) };
}

// A short film for the samples that play one together. Browsers ask for ranges.
const FILM = (() => { try { return readFileSync(new URL('./film.mp4', import.meta.url)); } catch { return null; } })();
function film(req, res) {
  if (!FILM) return res.writeHead(404).end();
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  const from = m ? Number(m[1]) : 0;
  const to = Math.min(m?.[2] ? Number(m[2]) : FILM.length - 1, FILM.length - 1);
  if (from > to) return res.writeHead(416, { 'content-range': `bytes */${FILM.length}` }).end();
  res.writeHead(m ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': to - from + 1, 'cache-control': 'public, max-age=86400', ...(m ? { 'content-range': `bytes ${from}-${to}/${FILM.length}` } : {}) });
  res.end(FILM.subarray(from, to + 1));
}

const server = http.createServer(async (req, res) => {
  try {
    if (!requests.take(client(req))) return res.writeHead(429, { 'retry-after': '5' }).end();
    const h = parseHost(req.headers.host, DOMAIN);
    if (!h) return res.writeHead(404).end();
    const url = new URL(req.url, 'http://x');
    if (Object.hasOwn(scripts, url.pathname)) return res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=300' }).end(scripts[url.pathname]);
    if (url.pathname === '/__demo/film.mp4') return film(req, res);
    if (h.app === 'hooks') return await hook(req, res);
    if (h.app === 'status') {
      const st = state();
      const origin = SITES.includes(req.headers.origin) ? req.headers.origin : SITES[0];
      const wait = waits([...live.values()], apps, MAX);
      // wait: every seat is taken, and the next one is free in so many seconds at the earliest.
      return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': origin, vary: 'origin' })
        .end(JSON.stringify({ open: !st.closed, reason: st.closed ? st.reason : undefined, apps: Object.fromEntries(Object.entries(apps).filter(([, a]) => a.public && !a.off).map(([n, a]) => [n, { b: a.b || null, host: hostOf(n), wait: wait(a) || undefined }])) }));
    }
    const held = cookie(req.headers.cookie, SID_COOKIE);
    Object.assign(h, sessionIn(h, held, url));
    if (!Object.hasOwn(apps, h.app) || hostOf(h.app) !== h.name || !previewOk(req, res, h.app, url)) return page(res, 404, 'missing');
    const enter = (id, to) => {
      const old = res.getHeader('set-cookie') || [];
      res.setHeader('set-cookie', [].concat(old, `${SID_COOKIE}=${h.app === h.name ? '' : h.app + '.'}${id}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=3600`));
      res.writeHead(302, { location: to, 'cache-control': 'no-store' }).end();
    };
    const first = apps[h.app].a || '/';
    const tester = hasPreview(req) || !!res.getHeader('set-cookie');
    const open = (to) => {
      const id = sid();
      granted.set(`${h.app}--${id}`, Date.now());
      return enter(id, to);
    };
    if (url.pathname === '/__demo/start') {
      const ok = tester || work.check(url.searchParams.get('q'), url.searchParams.get('n'), `${h.app}|${client(req)}`);
      return ok ? open(first) : startPage(req, res, h.app);
    }
    if (url.pathname === '/__demo/join') {
      const to = url.searchParams.get('to') || '/';
      if (!SID.test(url.searchParams.get('sid') || '') || !/^\/(?![/\\])/.test(to)) return page(res, 404, 'missing');
      return enter(url.searchParams.get('sid'), to);
    }
    if (!SID.test(h.sid)) {
      if (!isPage(req)) return res.writeHead(404, { 'cache-control': 'no-store' }).end();
      url.searchParams.delete('demo-preview');
      if (!tester) return h.side === 'b' ? page(res, 410, 'ended') : startPage(req, res, h.app);
      return open(url.pathname === '/' ? first : url.pathname + url.search);
    }
    if (url.pathname === '/__demo/config.json') {
      const s = live.get(`${h.app}--${h.sid}`);
      return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ sid: h.sid, fill: h.side === 'b' ? apps[h.app].fillB : apps[h.app].fill, endsAt: s && Number.isFinite(s.endsAt) ? s.endsAt : null, left: s && Number.isFinite(s.endsAt) ? s.endsAt - Date.now() : null, live: !!s?.called, css: apps[h.app].css, auto: apps[h.app].auto, sites: SITES }));
    }
    if (url.pathname === '/__demo/live') {
      const s = live.get(`${h.app}--${h.sid}`);
      if (req.method !== 'POST' || !s?.ip) return res.writeHead(404, { 'cache-control': 'no-store' }).end();
      await called(s);
      return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ endsAt: s.endsAt, left: s.endsAt - Date.now() }));
    }
    if (url.pathname === '/__demo/end') {
      // The page around the frames was left: the seat is free for someone else.
      const key = `${h.app}--${h.sid}`;
      if (req.method === 'POST' && live.get(key)?.ip) finish(key, true);
      return res.writeHead(204, { 'cache-control': 'no-store' }).end();
    }
    if (url.pathname === '/__demo/guest' && apps[h.app].guest) {
      return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'content-security-policy': ANCESTORS }).end(guestPage);
    }
    if (url.pathname === '/__demo/guest-token' && req.method === 'POST' && live.get(`${h.app}--${h.sid}`)?.ip) {
      const { token } = await launcher('/guest', { app: h.app, sid: h.sid });
      return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ token, camera: !!apps[h.app].guest.camera }));
    }
    if (url.pathname.startsWith('/__demo/pay/')) return await checkout(req, res, h, url.pathname.slice(12));
    const s = await session(req, res, h);
    if (!s?.ip) return;
    if (req.method === 'POST') s.poster = h.side; // the side that asks for a payment is the side that pays
    proxy(req, res, s);
  } catch (e) {
    console.error(String(e));
    res.headersSent ? res.destroy() : res.writeHead(500).end();
  }
});

server.on('upgrade', (req, socket, head) => {
  const h = parseHost(req.headers.host, DOMAIN);
  if (h) Object.assign(h, sessionIn(h, cookie(req.headers.cookie, SID_COOKIE)));
  const s = h && live.get(`${h.app}--${h.sid}`);
  if (!s?.ip || !requests.take(client(req))) return socket.destroy();
  const o = upstream(req, s);
  o.headers.connection = 'Upgrade';
  o.headers.upgrade = req.headers.upgrade;
  const up = http.request(o);
  up.on('upgrade', (r, us, uh) => {
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    if (uh.length) socket.write(uh);
    if (head.length) us.write(head);
    us.pipe(socket).pipe(us);
    const end = () => { us.destroy(); socket.destroy(); };
    us.on('error', end); socket.on('error', end); us.on('close', end); socket.on('close', end);
  });
  up.on('response', () => socket.destroy());
  up.on('error', () => socket.destroy());
  up.end();
});

for (const v of await launcher('/list').catch(() => [])) live.set(`${v.app}--${v.sid}`, { ...v, called: v.called ? Promise.resolve() : undefined, key: `${v.app}--${v.sid}`, client: '', since: Date.now() });
server.listen(Number(process.env.PORT || 8090), '127.0.0.1');
if (process.env.STRIPE_LISTEN) payments.api().listen(12111, process.env.STRIPE_LISTEN);
