import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { Limiter, Work, addressKey, cookie, cookiesIn, cookiesOut, fillEnv, langOf, parseHost, review, verifyWebhook, waits } from '../lib.mjs';
import { Pool, clean, revoke } from '../pool.mjs';
import { apps, hostOf, isShared } from '../run.mjs';
import { Payments, group, total } from '../stripe.mjs';

const D = 'example.com';
test('parseHost', () => {
  assert.deepEqual(parseHost(`random-chat-demo.${D}:443`, D), { app: 'random-chat', side: 'a' });
  assert.deepEqual(parseHost(`random-chat-demo-b.${D}`, D), { app: 'random-chat', side: 'b' });
  for (const h of ['', D, `random-chat.${D}`, `a.b-demo.${D}`, `-demo.${D}`, 'x-demo.other.com']) assert.equal(parseHost(h, D), null, h);
});
test('one language per page', () => {
  const of = (url, al) => langOf({ url, headers: { 'accept-language': al } });
  assert.deepEqual([of('/__demo/start?lang=ja', 'en-US'), of('/__demo/start?lang=en', 'ja'), of('/', 'ja,en;q=0.8'), of('/', 'en,ja;q=0.8'), of('/')], ['ja', 'en', 'ja', 'en', 'en']);
});
test('the buttons that begin a call are in the sample', () => {
  for (const [name, a] of Object.entries(apps)) {
    if (!a.auto) continue;
    assert.ok(a.auto.press.length && a.auto.media.audio, name);
    const dir = new URL(`../../${name}/`, import.meta.url);
    const text = readdirSync(dir, { recursive: true }).filter((f) => !/node_modules|\.next/.test(f) && /\.(tsx|html)$/.test(f)).map((f) => readFileSync(new URL(String(f).replaceAll('\\', '/'), dir), 'utf8')).join('\n');
    for (const b of a.auto.press) assert.ok(text.includes(`>${b}</button>`), `${name}: ${b}`);
  }
});
test('cookies belong to a session', () => {
  const out = cookiesOut(['s=1; Path=/; HttpOnly; Domain=example.com; Max-Age=999999', 'old=; Max-Age=0; Path=/'], 'abcdefgh1234');
  assert.deepEqual(out, ['demo.abcdefgh1234.s=1; Path=/; HttpOnly; Max-Age=3600', 'demo.abcdefgh1234.old=; Path=/; Max-Age=0']);
  assert.equal(cookiesIn('site=x; demo.abcdefgh1234.s=1; demo.zzzzzzzz1234.s=2', 'abcdefgh1234'), 's=1');
  assert.equal(cookie('a=1; b=2', 'b'), '2');
});
test('fillEnv', () => assert.deepEqual(fillEnv({ R: 'x-{sid}', O: '{origin}/a' }, { sid: 's', origin: 'https://o' }), { R: 'x-s', O: 'https://o/a' }));
test('Limiter', () => {
  let t = 0;
  const l = new Limiter(1, 2, () => t);
  assert.deepEqual([l.take('a'), l.take('a'), l.take('a'), l.take('b')], [true, true, false, true]);
  t = 1000;
  assert.equal(l.take('a'), true);
});
test('an IPv6 subscriber is one address', () => {
  assert.equal(addressKey('203.0.113.7'), '203.0.113.7');
  assert.equal(addressKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(addressKey('2001:db8:0:1:2:3:4:5'), addressKey('2001:0DB8::1:ffff:0:0:9'));
  assert.notEqual(addressKey('2001:db8:0:1::5'), addressKey('2001:db8:0:2::5'));
});
test('the check before a demo', () => {
  // solve.js is a worker of the page; here its function is called directly.
  const solve = vm.runInThisContext(readFileSync(new URL('../solve.js', import.meta.url), 'utf8') + ';solve');
  let t = 1797000000000;
  const w = new Work('secret', { parts: 3, bits: 8 }, () => t);
  const round = (who) => { const q = w.ask(who); return [q.question, solve(q.seed, q.parts, q.bits).join('.')]; };
  const [q, n] = round('random-chat|203.0.113.7');
  assert.equal(w.check(q, n, 'random-chat|203.0.113.8'), false, 'another address');
  assert.equal(w.check(q, n, 'live-stage|203.0.113.7'), false, 'another sample');
  assert.equal(w.check(q, n.split('.').slice(1).join('.'), 'random-chat|203.0.113.7'), false, 'a part is missing');
  assert.equal(w.check(q.replace(/^\d/, '2'), n, 'random-chat|203.0.113.7'), false, 'a changed time');
  assert.equal(w.check(q, n, 'random-chat|203.0.113.7'), true);
  assert.equal(w.check(q, n, 'random-chat|203.0.113.7'), false, 'used twice');
  const [q2, n2] = round('a|b');
  const wrong = n2.split('.').map((x) => Number(x) + 1).join('.');
  assert.equal(w.check(q2, wrong, 'a|b'), false, 'a wrong answer');
  t += 120001;
  assert.equal(w.check(q2, n2, 'a|b'), false, 'too late');
  for (const x of ['', null, 'x.y.z', '1'.repeat(500)]) assert.equal(w.check(x, n, 'a|b'), false);
});
test('when a seat is free again', () => {
  const list = { web: {}, talk: { ai: true }, lent: { pool: true } };
  const max = { all: 3, ai: 1, pool: 1 };
  const one = waits([{ app: 'talk', endsAt: 61000 }], list, max, 1000);
  assert.deepEqual([one(list.web), one(list.talk), one(list.lent)], [0, 60, 0]);
  const full = waits([{ app: 'web', endsAt: 31000 }, { app: 'web', endsAt: Infinity }, { app: 'talk', endsAt: 61000 }], list, max, 1000);
  assert.deepEqual([full(list.web), full(list.talk)], [30, 60]);
  assert.equal(waits([], list, max)(list.web), 0);
});
test('verifyWebhook', () => {
  const body = Buffer.from('{"a":1}');
  const t = 1000;
  const v = createHmac('sha256', 'whsec_x').update(`${t}.`).update(body).digest('hex');
  assert.equal(verifyWebhook(body, `t=${t},v1=${'0'.repeat(64)},v1=${v}`, 'whsec_x', t * 1000), true);
  assert.equal(verifyWebhook(body, `t=${t},v1=${v}`, 'whsec_y', t * 1000), false);
  assert.equal(verifyWebhook(body, `t=${t},v1=${v}`, 'whsec_x', (t + 301) * 1000), false);
  assert.equal(verifyWebhook(body, '', 'whsec_x'), false);
});
test('review closes old rooms and counts minutes', () => {
  const now = Date.parse('2026-12-12T00:05:00Z');
  const r = review([{ name: 'old', createdAt: '2026-12-12T00:00:00Z', participantCount: 2 }, { name: 'new', createdAt: '2026-12-12T00:04:00Z', participantCount: 4 }], { now, maxAgeMs: 300000, elapsedMs: 10000 });
  assert.equal(r.minutes, 1);
  assert.deepEqual(r.close.map((x) => x.name), ['old']);
});
test('the Stripe stand-in', async () => {
  const form = new URLSearchParams({ 'line_items[0][quantity]': '10', 'line_items[0][price_data][unit_amount]': '150', 'line_items[0][price_data][currency]': 'usd', 'payment_intent_data[capture_method]': 'manual', 'payment_intent_data[metadata][readingId]': 'r1', 'metadata[readingId]': 'r1', success_url: 'https://k.demo/reading/r1' });
  assert.equal(total(form), 1500);
  assert.deepEqual(group(form, 'payment_intent_data[metadata]'), { readingId: 'r1' });
  const p = new Payments({ secret: 'whsec_s', sessionOf: () => ({ key: 'k', host: 'k.demo' }) });
  const srv = p.api().listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const s = await (await fetch(`${base}/v1/checkout/sessions`, { method: 'POST', body: form })).json();
  assert.match(s.url, /^https:\/\/k\.demo\/__demo\/pay\/[0-9a-f]{24}$/);
  const pay = p.find(s.url.split('/').pop(), 'k');
  assert.equal(p.find(s.url.split('/').pop(), 'other'), null);
  await p.pay(pay, { ip: '127.0.0.1', port: 9 }, '/hook');
  assert.equal(pay.intent.amount_capturable, 1500);
  const c = await (await fetch(`${base}/v1/payment_intents/${pay.intent.id}/capture`, { method: 'POST', body: 'amount_to_capture=300' })).json();
  assert.equal(c.amount_received, 300);
  srv.close();
});
test('apps.json', () => {
  for (const [n, a] of Object.entries(apps)) {
    assert.match(n, /^[a-z0-9][a-z0-9-]*$/);
    assert.ok(!n.includes('--'), n);
    assert.ok(n.length + 7 <= 63, `${n} does not fit in a DNS label`);
    if (a.b?.startsWith('^')) new RegExp(a.b);
  }
});

test('public samples keep the visitors apart', () => {
  for (const [name, a] of Object.entries(apps)) {
    if (a.public) assert.ok(!a.hold && !a.off, name);
    const rooms = Object.entries(a.env || {}).filter(([k]) => /_ROOM$|ROOM_PREFIX$/.test(k));
    if (!a.pool) for (const [k, v] of rooms) assert.match(v, /\{sid\}/, `${name} ${k}`);
    // Without a lent project ("pool") a container uses the common one, so a public sample
    // has to say how its rooms differ from visit to visit: a room variable
    // with {sid}, or "rooms": "per-call" for a sample that names a new room
    // for every call by itself. A sample with one fixed room and neither
    // would put every visitor in the same room.
    if (a.public) assert.ok(a.pool || rooms.length > 0 || a.rooms === 'per-call', `${name}: no room variable with {sid} and no "rooms": "per-call"`);
    if (a.rooms !== undefined) assert.equal(a.rooms, 'per-call', name);
  }
});

test('samples on a shared name', () => {
  assert.equal(hostOf('random-chat'), 'random-chat');
  for (const [name, a] of Object.entries(apps)) if (a.shared) assert.ok(isShared(hostOf(name)), name);
  assert.ok(!Object.keys(apps).some(isShared));
});

test('a lent project is cleaned before it is lent, and again before the next visitor', async () => {
  const log = [];
  const pool = new Pool([{ project: 'p1' }, { project: 'p2' }], async (s) => void log.push(s.project));
  assert.equal(pool.take(), null);
  await new Promise(setImmediate);
  const first = pool.take();
  assert.equal(first.project, 'p1');
  await pool.release(first);
  assert.deepEqual(log, ['p1', 'p2', 'p1']);
  assert.equal(pool.take().project, 'p2');
  assert.equal(pool.take().project, 'p1');
  assert.equal(pool.take(), null);
});

// What the API answers to POST /v1/tokens/revoke-all at `at` (ms): the start of the next second.
const revoked = (at) => new Response(JSON.stringify({ tokensValidFrom: new Date(Math.floor(at / 1000) * 1000 + 1000).toISOString() }), { status: 200 });

test('cleaning puts every moderation field back by name', async (t) => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, o) => {
    if (o.method === 'PATCH') sent.push(JSON.parse(o.body));
    if (String(url).endsWith('/v1/tokens/revoke-all')) return revoked(Date.now());
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  });
  await clean({ project: 'p1', api_secret: 'x' }, Date.now, async () => {});
  for (const k of ['actions', 'thresholds']) assert.deepEqual(Object.keys(sent[0][k]).sort(), ['dangerous', 'sexual', 'violence']);
  assert.equal(sent[0].failMode, 'open');
  assert.equal(sent[0].allowExternalProcessing, false);
});

test('cleaning revokes the tokens of the last visitor first, and a project that cannot is not lent', async (t) => {
  const calls = [];
  let api = 1_800_000_000_000; // the API's clock; this machine's is `local`
  let local = api;
  let answer = () => revoked(api);
  t.mock.method(globalThis, 'fetch', async (url, o) => {
    const path = new URL(url).pathname;
    calls.push(`${o.method} ${path}`);
    if (path === '/v1/tokens/revoke-all') return answer();
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  });
  const waited = [];
  const wait = async (ms) => { waited.push(ms); local += ms; api += ms; };
  const slot = { project: 'p1', api_secret: 'x' };

  // The revocation comes before the rooms are closed, and the project rests until its instant.
  await clean(slot, () => local, wait);
  assert.equal(calls[0], 'POST /v1/tokens/revoke-all');
  assert.equal(calls.filter((c) => c.endsWith('revoke-all')).length, 1);
  assert.deepEqual(waited, [1000]);

  // This machine's clock is 5 s ahead of the API's: a sample may have signed a token up to
  // 5 s "after" the first instant. It revokes again until the instant has passed that.
  calls.length = waited.length = 0;
  local = api + 5000;
  await clean(slot, () => local, wait);
  assert.ok(calls.filter((c) => c.endsWith('revoke-all')).length > 1);
  assert.ok(await revoke(slot) > local - waited.reduce((a, b) => a + b, 0));

  // An API without the call (404), or one that answers without the instant: no cleaning, no lending.
  local = api;
  for (const bad of [() => new Response('{}', { status: 404 }), () => new Response('{}', { status: 200 })]) {
    answer = bad;
    await assert.rejects(clean(slot, () => local, wait), /tokensValidFrom/);
  }
  answer = () => new Response('{}', { status: 500 });
  await assert.rejects(clean(slot, () => local, wait), /revoke-all 500/);
  const pool = new Pool([slot], () => Promise.reject(new Error('no')));
  await new Promise(setImmediate);
  assert.equal(pool.take(), null);
});
