import { after, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken, signWebhook } from '@purpleume/server';

import { fakeSmtp, textOf } from './fake-smtp.mjs';

// Made-up secrets of the right shape. Tokens and links are signed locally,
// mail goes to the local fake SMTP server and REST calls to a fake fetch.
const smtp = await fakeSmtp({ refuse: ['bounce@example.com'] });
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PURPLEUME_WEBHOOK_SECRET = 'whsec_test_secret_for_the_tests';
process.env.HOST_PASSCODE = 'correct horse battery';
process.env.APP_URL = 'https://calls.example.com/';
process.env.SMTP_URL = smtp.url;
process.env.MAIL_FROM = 'Calls <invites@example.com>';
delete process.env.UPSTASH_REDIS_REST_URL;

const rest = [];
let present = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  rest.push({ method: init.method ?? 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams) });
  if (u.pathname.endsWith('/participants')) return Response.json({ data: present.map((identity) => ({ identity, sid: 'pa_1' })), nextCursor: null });
  if ((init.method ?? 'GET') === 'DELETE') {
    const identity = decodeURIComponent(u.pathname.split('/').pop());
    return present.includes(identity) ? new Response(null, { status: 204 }) : Response.json({ error: { code: 'not_found', message: 'not in the room' } }, { status: 404 });
  }
  return Response.json({ error: { code: 'not_found', message: '?' } }, { status: 404 });
};

const invites = await import('../api/invites.js');
const { POST: invitation } = await import('../api/invitation.js');
const { POST: join } = await import('../api/join.js');
const { POST: revoke } = await import('../api/revoke.js');
const { POST: webhook } = await import('../api/webhook.js');
const { signInvite, verifyInvite } = await import('../lib/links.js');
const { escapeText, fold, icsFor } = await import('../lib/ics.js');
const { getInvite } = await import('../lib/store.js');

after(() => smtp.close());
beforeEach(() => {
  rest.length = 0;
  present = [];
});

let ip = 0;
function req(path, body, { host = false, method = 'POST' } = {}) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++ip}`, ...(host ? { authorization: 'Bearer correct horse battery' } : {}) },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
}
const inAnHour = () => new Date(Date.now() + 3600_000).toISOString();
const soon = () => new Date(Date.now() + 5 * 60_000).toISOString();

/** Sends invites and returns the link value of each address, read from the mail. */
async function inviteAndRead(addresses, startsAt = soon()) {
  const before = smtp.messages.length;
  const res = await invites.POST(req('/api/invites', { room: 'weekly-review', title: 'Weekly review', startsAt, minutes: 30, timeZone: 'Asia/Tokyo', addresses, message: 'See you there' }, { host: true }));
  assert.equal(res.status, 201);
  const body = await res.json();
  const mails = smtp.messages.slice(before);
  const links = Object.fromEntries(mails.map((m) => [m.to[0], /join\.html#i=([A-Za-z0-9_.-]+)/.exec(textOf(m.data))?.[1]]));
  return { body, mails, links };
}

describe('links', () => {
  test('a signed value goes there and back, and a changed one is refused', () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const v = signInvite({ id: 'i1', room: 'r1', exp });
    assert.deepEqual(verifyInvite(v), { id: 'i1', room: 'r1', exp });
    const [body, mac] = v.split('.');
    const other = Buffer.from(JSON.stringify({ v: 1, id: 'i2', room: 'r1', exp })).toString('base64url');
    assert.ok(verifyInvite(`${other}.${mac}`).error);
    assert.ok(verifyInvite(`${body}.${mac.slice(1)}x`).error);
    assert.ok(verifyInvite('nonsense').error);
    assert.equal(verifyInvite(signInvite({ id: 'i1', room: 'r1', exp: 1 })).error, 'this invite has expired');
  });
});

describe('calendar file', () => {
  test('escapes text, folds long lines and holds the link', () => {
    assert.equal(escapeText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
    const folded = fold('X'.repeat(200));
    assert.ok(folded.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
    const ics = icsFor({ uid: 'u1', title: 'Review, weekly', startsAt: '2026-12-15T01:00:00Z', minutes: 45, url: 'https://x/join.html#i=abc', description: 'Hi' }, new Date('2026-12-09T00:00:00Z'));
    assert.match(ics, /DTSTART:20261215T010000Z\r\nDTEND:20261215T014500Z/);
    assert.match(ics, /SUMMARY:Review\\, weekly/);
    assert.match(ics.replace(/\r\n /g, ''), /URL:https:\/\/x\/join\.html#i=abc/);
  });
});

describe('POST /api/invites', () => {
  test('needs the organizer passcode, and sends nothing without it', async () => {
    const before = smtp.messages.length;
    assert.equal((await invites.POST(req('/api/invites', { room: 'r', title: 't', startsAt: soon(), addresses: 'a@example.com' }))).status, 401);
    assert.equal(smtp.messages.length, before);
  });

  test('checks the input', () => {
    assert.deepEqual(invites.parseAddress('Ana <Ana@Example.com>'), { name: 'Ana', email: 'ana@example.com' });
    assert.deepEqual(invites.parseAddress('ben@example.com'), { name: '', email: 'ben@example.com' });
    assert.equal(invites.parseAddress('not an address'), null);
    const ok = { room: 'r1', title: 't', startsAt: soon(), addresses: 'a@example.com' };
    assert.ok(!invites.parse(ok).error);
    assert.ok(invites.parse({ ...ok, addresses: 'a@example.com\nnope' }).error);
    assert.ok(invites.parse({ ...ok, addresses: Array.from({ length: 21 }, (_, i) => `u${i}@example.com`).join('\n') }).error);
    assert.ok(invites.parse({ ...ok, startsAt: '2020-01-01T00:00:00Z' }).error);
    assert.ok(invites.parse({ ...ok, room: 'a b' }).error);
  });

  test('one email per address, each with its own link and a calendar file', async () => {
    const { body, mails, links } = await inviteAndRead('Ana <ana@example.com>\nben@example.com');
    assert.deepEqual(body.invites.map((i) => [i.email, i.mail]), [['ana@example.com', 'sent'], ['ben@example.com', 'sent']]);
    assert.equal(mails.length, 2);
    const ana = textOf(mails.find((m) => m.to[0] === 'ana@example.com').data);
    assert.match(ana, /Subject: Invitation: Weekly review/);
    assert.match(ana, /Hello Ana,/);
    assert.match(ana, /GMT\+9/); // the organizer's time zone
    assert.match(ana, /Content-Type: text\/calendar/);
    assert.match(ana, /BEGIN:VEVENT/);
    assert.ok(ana.includes('https://calls.example.com/join.html#i='));
    assert.notEqual(links['ana@example.com'], links['ben@example.com']);
    assert.equal(verifyInvite(links['ana@example.com']).room, 'weekly-review');
  });

  test('an address the mail server refuses is marked, the others are sent', async () => {
    const { body } = await inviteAndRead('bounce@example.com\ncleo@example.com');
    assert.deepEqual(body.invites.map((i) => i.mail), ['failed', 'sent']);
  });
});

describe('the join page', () => {
  test('showing the invitation mints no token', async () => {
    const { links } = await inviteAndRead('dan@example.com');
    const res = await invitation(req('/api/invitation', { invite: links['dan@example.com'] }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.title, 'Weekly review');
    assert.equal(body.token, undefined);
  });

  test('Join mints a token whose identity is the invite id, not the address', async () => {
    const { body, links } = await inviteAndRead('Eve <eve@example.com>');
    const res = await join(req('/api/join', { invite: links['eve@example.com'] }));
    assert.equal(res.status, 200);
    const { claims } = decodeToken((await res.json()).token);
    assert.equal(claims.room, 'weekly-review');
    assert.equal(claims.sub, `inv-${body.invites[0].id}`);
    assert.equal(claims.name, 'Eve');
    assert.ok(!JSON.stringify(claims).includes('eve@example.com'));
    assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false });
    assert.equal(claims.exp - claims.iat, 600);
  });

  test('a link that was changed, or a meeting that is far off, gets no token', async () => {
    assert.equal((await join(req('/api/join', { invite: 'abc.def' }))).status, 400);
    const { links } = await inviteAndRead('fay@example.com', inAnHour());
    const res = await join(req('/api/join', { invite: links['fay@example.com'] }));
    assert.equal(res.status, 425);
    assert.ok((await res.json()).opensAt);
  });
});

describe('organizer', () => {
  test('lists invites with who is in the room', async () => {
    const { body } = await inviteAndRead('gus@example.com\nhal@example.com');
    present = [`inv-${body.invites[0].id}`];
    const res = await invites.GET(req('/api/invites?room=weekly-review', null, { host: true, method: 'GET' }));
    const list = (await res.json()).invites;
    assert.equal(list.find((i) => i.email === 'gus@example.com').inRoom, true);
    assert.equal(list.find((i) => i.email === 'hal@example.com').inRoom, false);
    assert.deepEqual(rest.at(-1), { method: 'GET', path: '/v1/rooms/weekly-review/participants', query: {} });
  });

  test('revoking removes the invitee with a ban, and the link stops working', async () => {
    const { body, links } = await inviteAndRead('ivy@example.com');
    const id = body.invites[0].id;
    present = [`inv-${id}`];
    const res = await revoke(req('/api/revoke', { id }, { host: true }));
    assert.deepEqual(await res.json(), { id, revoked: true, removed: true });
    const del = rest.find((r) => r.method === 'DELETE');
    assert.equal(del.path, `/v1/rooms/weekly-review/participants/inv-${id}`);
    assert.equal(del.query.ban, 'true');
    assert.equal((await join(req('/api/join', { invite: links['ivy@example.com'] }))).status, 403);
    assert.equal((await invitation(req('/api/invitation', { invite: links['ivy@example.com'] }))).status, 403);
  });

  test('revoking someone who is not in the room only revokes', async () => {
    const { body } = await inviteAndRead('jon@example.com');
    assert.equal((await (await revoke(req('/api/revoke', { id: body.invites[0].id }, { host: true }))).json()).removed, false);
    assert.equal((await revoke(req('/api/revoke', { id: body.invites[0].id }))).status, 401);
  });
});

describe('POST /api/webhook', () => {
  function delivery(event, secret = process.env.PURPLEUME_WEBHOOK_SECRET) {
    const raw = JSON.stringify(event);
    return new Request('http://localhost/api/webhook', { method: 'POST', headers: { 'Purpleume-Signature': signWebhook(raw, secret, new Date()), 'Purpleume-Event-Id': event.id }, body: raw });
  }
  const joined = (identity, room = 'weekly-review') => ({ id: `evt_${identity}`, type: 'participant.joined', created: 1796800000, data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity } } });

  test('refuses a bad signature', async () => {
    assert.equal((await webhook(delivery(joined('inv-x'), 'whsec_other'))).status, 400);
  });

  test('participant.joined of an invitee marks the invite attended, once', async () => {
    const { body } = await inviteAndRead('kim@example.com');
    const id = body.invites[0].id;
    assert.equal((await (await webhook(delivery(joined(`inv-${id}`)))).json()).status, 'attended');
    assert.equal((await getInvite(id)).attendedAt, new Date(1796800000 * 1000).toISOString());
    assert.equal((await (await webhook(delivery(joined(`inv-${id}`)))).json()).status, 'handled');
    assert.equal((await (await webhook(delivery(joined(`inv-${id}`, 'another-room')))).json()).status, 'handled');
  });
});
