// @vitest-environment node
import { beforeEach, describe, expect, test } from 'vitest';
import { decodeToken, signWebhook } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PRESENTER_PASSCODE = 'stage door 42 open';
process.env.WEBINAR_ROOM = 'webinar-test';
const SECRET = 'whsec_' + 'test'.repeat(8);
process.env.PURPLEUME_WEBHOOK_SECRET = SECRET;

const join = await import('../api/join.js');
const session = await import('../api/session.js');
const token = await import('../api/token.js');
const stage = await import('../api/stage.js');
const vote = await import('../api/vote.js');
const attendance = await import('../api/attendance.js');
const webhook = await import('../api/webhooks/purpleume.js');
const { COOKIE, sessionValue, setRest, TRIES } = await import('../api/_lib.js');
const { MemoryKv, setKv } = await import('../api/_kv.js');
const { handleWebhook, summarize } = await import('../api/_attendance.js');

const presenter = { id: 'p1', name: 'Pia', role: 'presenter' };
const attendee = { id: 'a1', name: 'Ann', role: 'attendee' };
const attendee2 = { id: 'a2', name: 'Abe', role: 'attendee' };

/** A request with the session cookie of `who` (or none). */
function request(path, who, body, method = 'POST', headers = {}) {
  const h = { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.7', ...headers };
  if (who) h.cookie = `other=1; ${COOKIE}=${sessionValue(who)}`;
  return new Request(`http://localhost${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** Records the messages the routes send through the REST API. */
function fakeRest(fail) {
  const sent = [];
  setRest({
    rooms: {
      sendMessage: async (room, msg) => {
        sent.push([room, msg]);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
    },
  });
  return sent;
}

let store;
beforeEach(() => {
  store = new MemoryKv();
  setKv(store);
});

describe('join and session', () => {
  test('the presenter passcode makes a presenter; none makes an attendee', async () => {
    const ok = await join.POST(request('/api/join', null, { name: 'Pia', passcode: 'stage door 42 open' }));
    expect(await ok.json()).toEqual({ role: 'presenter', name: 'Pia' });
    const cookie = ok.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^webinar=[\w-]+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
    // The cookie it set is the session the guards read.
    const s = await session.GET(new Request('http://localhost/api/session', { headers: { cookie: cookie.split(';')[0] } }));
    expect(await s.json()).toMatchObject({ role: 'presenter', name: 'Pia' });
    expect(await (await join.POST(request('/api/join', null, { name: 'Ann' }))).json()).toEqual({ role: 'attendee', name: 'Ann' });
  });

  test('a wrong passcode or an empty name is refused', async () => {
    expect((await join.POST(request('/api/join', null, { name: 'Eve', passcode: 'guess' }))).status).toBe(403);
    expect((await join.POST(request('/api/join', null, { name: '  ' }))).status).toBe(400);
    expect((await join.POST(request('/api/join', null, { name: 'a\u0000b' }))).status).toBe(400);
  });

  test('wrong passcodes from one address are limited', async () => {
    const wrong = () => join.POST(request('/api/join', null, { name: 'Eve', passcode: 'guess' }, 'POST', { 'x-forwarded-for': '203.0.113.9' }));
    for (let i = 0; i < TRIES; i++) expect((await wrong()).status).toBe(403);
    expect((await wrong()).status).toBe(429);
  });

  test('no session or a forged one: 401', async () => {
    expect((await session.GET(request('/api/session', null, undefined, 'GET'))).status).toBe(401);
    const forged = new Request('http://localhost/api/session', { headers: { cookie: 'webinar=eyJyb2xlIjoicHJlc2VudGVyIn0.forged' } });
    expect((await session.GET(forged)).status).toBe(401);
  });
});

describe('POST /api/token', () => {
  test('a presenter may publish camera, microphone and screen, and send messages', async () => {
    const res = await token.POST(request('/api/token', presenter));
    expect(res.status).toBe(200);
    const { claims } = decodeToken((await res.json()).token);
    expect(claims.room).toBe('webinar-test');
    expect(claims.sub).toBe('presenter-p1');
    expect(claims.name).toBe('Pia');
    expect(claims.exp - claims.iat).toBe(token.TTL);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
  });

  test('an attendee watches: no publishing, but may send questions', async () => {
    const { claims } = decodeToken((await (await token.POST(request('/api/token', attendee))).json()).token);
    expect(claims.sub).toBe('attendee-a1');
    expect(claims.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
  });

  test('no session gets no token', async () => {
    expect((await token.POST(request('/api/token', null))).status).toBe(401);
  });
});

describe('stage and votes', () => {
  const q = { key: 'attendee-a1:q1', text: 'Will the slides be shared?', asker: 'Ann' };

  test('a presenter approves: kept on the server and sent to everyone on "stage", once', async () => {
    const sent = fakeRest();
    expect((await stage.POST(request('/api/stage', presenter, q))).status).toBe(200);
    expect(sent).toHaveLength(1);
    const [room, msg] = sent[0];
    expect(room).toBe('webinar-test');
    expect(msg.topic).toBe('stage');
    expect(msg.to).toBeUndefined();
    expect(JSON.parse(msg.payload).text).toBe(q.text);
    const late = await (await stage.GET(request('/api/stage', attendee, undefined, 'GET'))).json();
    expect(late.questions.map((x) => x.key)).toEqual([q.key]);
    await stage.POST(request('/api/stage', presenter, q));
    expect(sent).toHaveLength(1);
  });

  test('attendees cannot approve; a malformed question is refused', async () => {
    const sent = fakeRest();
    expect((await stage.POST(request('/api/stage', attendee, q))).status).toBe(403);
    expect((await stage.POST(request('/api/stage', null, q))).status).toBe(401);
    expect((await stage.POST(request('/api/stage', presenter, { ...q, key: 'presenter-p1:x' }))).status).toBe(400);
    expect((await stage.POST(request('/api/stage', presenter, { ...q, text: '' }))).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  test('the room not being open does not lose the approved question', async () => {
    fakeRest('not_found');
    expect((await stage.POST(request('/api/stage', presenter, q))).status).toBe(200);
    expect((await (await stage.GET(request('/api/stage', attendee, undefined, 'GET'))).json()).questions).toHaveLength(1);
  });

  test('one vote per identity; the count goes to everyone on "votes"', async () => {
    const sent = fakeRest();
    await stage.POST(request('/api/stage', presenter, q));
    expect(await (await vote.POST(request('/api/vote', attendee, { key: q.key }))).json()).toEqual({ key: q.key, votes: 1 });
    expect((await vote.POST(request('/api/vote', attendee, { key: q.key }))).status).toBe(409);
    expect(await (await vote.POST(request('/api/vote', attendee2, { key: q.key }))).json()).toEqual({ key: q.key, votes: 2 });
    expect((await vote.POST(request('/api/vote', attendee2, { key: 'attendee-a9:nope' }))).status).toBe(404);
    expect(sent.filter(([, m]) => m.topic === 'votes').map(([, m]) => JSON.parse(m.payload).votes)).toEqual([1, 2]);
  });
});

describe('attendance', () => {
  const S0 = 1_900_000_000;
  const now = new Date((S0 + 10) * 1000);
  let n = 0;
  function delivery(type, room, identity, created = S0, secret = SECRET) {
    const event = {
      id: `evt_${String(++n).padStart(26, '0')}`,
      type,
      created,
      region: 'global',
      project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
      apiVersion: '2026-11-15',
      data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity, name: 'Ann' } },
    };
    const body = JSON.stringify(event);
    return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': event.id }) };
  }

  test('joins and leaves are recorded once, and only presenters read the report', async () => {
    const j = delivery('participant.joined', 'webinar-test', 'attendee-a1');
    expect((await handleWebhook(j.body, j.headers, SECRET, store, 'webinar-test', now)).note).toBe('joined');
    expect((await handleWebhook(j.body, j.headers, SECRET, store, 'webinar-test', now)).note).toBe('duplicate');
    const l = delivery('participant.left', 'webinar-test', 'attendee-a1', S0 + 1800);
    expect((await handleWebhook(l.body, l.headers, SECRET, store, 'webinar-test', now)).note).toBe('left');
    const { attendees } = await (await attendance.GET(request('/api/attendance', presenter, undefined, 'GET'))).json();
    expect(attendees).toHaveLength(1);
    expect(attendees[0]).toMatchObject({ seconds: 1800, present: false });
    expect((await attendance.GET(request('/api/attendance', attendee, undefined, 'GET'))).status).toBe(403);
  });

  test('a wrong secret or a changed body is refused; other rooms are ignored', async () => {
    const bad = delivery('participant.joined', 'webinar-test', 'attendee-a1', S0, 'whsec_' + 'nope'.repeat(8));
    expect((await handleWebhook(bad.body, bad.headers, SECRET, store, 'webinar-test', now)).status).toBe(400);
    const good = delivery('participant.joined', 'webinar-test', 'attendee-a1');
    expect((await handleWebhook(good.body.replace('attendee-a1', 'attendee-a2'), good.headers, SECRET, store, 'webinar-test', now)).status).toBe(400);
    const other = delivery('participant.joined', 'another-room', 'attendee-a1');
    expect((await handleWebhook(other.body, other.headers, SECRET, store, 'webinar-test', now)).note).toBe('ignored');
    expect(await store.list('attendance:webinar-test')).toEqual([]);
  });

  test('the route reads the raw body: a signed delivery of now is answered 200, a forged one 400', async () => {
    const created = Math.floor(Date.now() / 1000);
    const event = JSON.stringify({ id: 'evt_route01', type: 'participant.joined', created, region: 'global', project: 'prj_1', apiVersion: '2026-11-15', data: { room: { name: 'webinar-test', sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'attendee-a1' } } });
    const send = (sig) => webhook.POST(new Request('http://localhost/api/webhooks/purpleume', { method: 'POST', headers: { 'Purpleume-Signature': sig, 'Purpleume-Event-Id': 'evt_route01' }, body: event }));
    expect((await send(signWebhook(event, 'whsec_' + 'nope'.repeat(8), created))).status).toBe(400);
    expect((await send(signWebhook(event, SECRET, created))).status).toBe(200);
  });

  test('the report adds up visits in event order, even out of order', () => {
    const e = (type, at) => ({ type, identity: 'attendee-a1', at });
    const [a] = summarize([e('left', 900), e('joined', 100), e('joined', 1000), e('left', 400), e('joined', 600)]);
    expect(a.seconds).toBe(600);
    expect(a.present).toBe(true);
    expect(a.firstJoined).toBe(100);
  });
});
