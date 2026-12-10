import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accept, correction, decode, encode, expectedPosition, micMuted, START } from '../src/playback.ts';
import { inviteFrom, inviteLinks, PartyServer } from '../src/session.ts';
import { clock, describeError, describeLeft } from '../src/words.ts';

type Call = { url: string; body: unknown };

function server(answers: { status: number; body: unknown }[]) {
  const calls: Call[] = [];
  const api = new PartyServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const a = answers.shift()!;
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
  });
  return { api, calls };
}

const INVITE = 'eyJyIjoicGFydHktYWJjIn0.c2ln';

test('start a party: the passcode and the video go to /api/party', async () => {
  const { api, calls } = server([{ status: 200, body: { room: 'party-abc', invite: INVITE } }]);
  assert.equal(await api.startParty('passcode-of-twelve', 'https://cdn.example.com/film.mp4'), INVITE);
  assert.deepEqual(calls, [{ url: 'http://127.0.0.1:3000/api/party', body: { passcode: 'passcode-of-twelve', video: 'https://cdn.example.com/film.mp4' } }]);
});

test('join, then a fresh token for the same seat', async () => {
  const { api, calls } = server([
    { status: 200, body: { token: 'first', identity: 'guest-1', seat: 'seat-1', room: 'party-abc', video: 'https://v/f.mp4' } },
    { status: 200, body: { token: 'second' } },
  ]);
  const session = await api.join(INVITE, 'Ana');
  assert.equal(session.video, 'https://v/f.mp4');
  assert.equal(session.identity, 'guest-1');
  const tokens = api.tokenSource(session);
  // The first token is used once, without a request.
  assert.equal(await tokens(), 'first');
  assert.equal(calls.length, 1);
  assert.equal(await tokens(), 'second');
  assert.deepEqual(calls[1].body, { invite: INVITE, name: 'Ana', seat: 'seat-1' });
});

test('the server\'s errors, and an unreachable server', async () => {
  await assert.rejects(server([{ status: 403, body: { error: 'invite: not a party of this server' } }]).api.join('x', 'Ana'), /not a party of this server/);
  await assert.rejects(server([{ status: 403, body: { error: 'wrong passcode' } }]).api.startParty('x', 'https://v'), /wrong passcode/);
  await assert.rejects(server([{ status: 502, body: null }]).api.join('x', 'Ana'), /answered 502/);
  const down = new PartyServer('http://127.0.0.1:3000', async () => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(down.join(INVITE, 'Ana'), /Cannot reach the party server at http:\/\/127\.0\.0\.1:3000/);
});

test('the invite in a link of the web page, of the app, or alone', () => {
  assert.equal(inviteFrom(`https://party.example.com/#invite=${INVITE}`), INVITE);
  assert.equal(inviteFrom(`purpleume-watchparty://join#invite=${INVITE}`), INVITE);
  assert.equal(inviteFrom(`  ${INVITE}  `), INVITE);
  assert.equal(inviteFrom('https://party.example.com/'), null);
  assert.equal(inviteFrom(''), null);
  assert.equal(inviteFrom('#invite=<script>'), null);
});

test('the two links to send', () => {
  assert.deepEqual(inviteLinks('https://party.example.com/', INVITE), {
    web: `https://party.example.com/#invite=${INVITE}`,
    app: `purpleume-watchparty://join#invite=${INVITE}`,
  });
});

// The playback rules are the web page's: the same messages, so phones and browsers move together.
test('playback messages: whole states, checked on the way in', () => {
  assert.equal(encode({ t: 'state', playing: true, position: 12.34567 }), '{"t":"state","playing":true,"position":12.346}');
  assert.deepEqual(decode(encode({ t: 'hello' })), { t: 'hello' });
  assert.deepEqual(decode('{"t":"state","playing":true,"position":3,"reply":true}'), { t: 'state', playing: true, position: 3, reply: true });
  for (const bad of ['', 'not json', 'null', '{"t":"state"}', '{"t":"state","playing":true,"position":-3}', '{"t":"other"}']) assert.equal(decode(bad), null);
});

test('expected position, drift and late joiners', () => {
  assert.equal(expectedPosition({ state: { playing: true, position: 10 }, at: 1000 }, 3500), 12.5);
  assert.equal(expectedPosition({ state: { playing: false, position: 10 }, at: 1000 }, 3500), 10);
  const a = { state: { playing: true, position: 100 }, at: 0 };
  assert.equal(correction(100.5, a, 0), null);
  assert.equal(correction(98.5, a, 0), 100);
  assert.equal(correction(0, { state: START, at: 0 }, 9999), null);
  assert.equal(accept({ reply: true }, false), true);
  assert.equal(accept({ reply: true }, true), false);
  assert.equal(accept({}, true), true);
});

test('push to talk while the film plays', () => {
  assert.equal(micMuted(true, false, false, false), false);
  assert.equal(micMuted(true, true, false, false), true);
  assert.equal(micMuted(true, true, true, false), false);
  assert.equal(micMuted(false, true, false, false), false);
  assert.equal(micMuted(false, false, false, true), true);
});

test('words and the clock', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(75.9), '1:15');
  assert.match(describeError({ code: 'limit_exceeded', message: 'x' }), /full for the plan/);
  assert.equal(describeError(new Error('wrong passcode')), 'wrong passcode');
  assert.equal(describeLeft('client_initiated'), 'You left the party.');
  assert.match(describeLeft('kicked', 'spending_limit'), /spending limit/);
});
