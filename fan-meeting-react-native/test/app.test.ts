import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FanServer, ServerError } from '../src/api.ts';
import { countdown, endsAtFromMessage, endsAtHere, screenFor, ticketCodeFrom, type Turn } from '../src/turn.ts';
import { describeError } from '../src/words.ts';

type Call = { url: string; method: string; credentials: string; body?: string };

function server(status: number, body: unknown) {
  const calls: Call[] = [];
  const api = new FanServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, method: init.method, credentials: init.credentials, body: init.body });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  });
  return { api, calls };
}

const CODE = '3b241101-e2bb-4255-8caf-4136c566a962';
const turn = (t: Partial<Turn>): Turn => ({ status: 'queued', name: 'Ana', position: 1, turnSeconds: 60, endsAt: 0, now: 0, ...t });

test('every request carries the cookie', async () => {
  const { api, calls } = server(200, { ok: true, token: 'tok', status: 'queued' });
  await api.redeem(CODE, 'Ana');
  await api.turn();
  await api.token();
  assert.deepEqual(
    calls.map((c) => [c.method, c.url.replace('http://127.0.0.1:3000', ''), c.credentials]),
    [
      ['POST', '/api/redeem', 'include'],
      ['GET', '/api/turn', 'include'],
      ['POST', '/api/token', 'include'],
    ],
  );
  assert.deepEqual(JSON.parse(calls[0].body!), { code: CODE, name: 'Ana' });
  assert.equal(calls[1].body, undefined);
});

test('turn: no ticket here is null, other errors throw', async () => {
  assert.equal(await server(401, { error: 'redeem a ticket first' }).api.turn(), null);
  await assert.rejects(server(500, { error: 'Set PURPLEUME_API_SECRET (see .env.example).' }).api.turn(), /PURPLEUME_API_SECRET/);
});

test('token: only during the turn', async () => {
  await assert.rejects(server(403, { error: 'It is not your turn.' }).api.token(), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 403);
    assert.equal(err.message, 'It is not your turn.');
    return true;
  });
});

test('redeem: the server\'s words for a bad ticket', async () => {
  await assert.rejects(server(404, { error: 'This ticket is not valid.' }).api.redeem(CODE, 'Ana'), /not valid/);
  await assert.rejects(server(410, { error: 'This ticket has been used.' }).api.redeem(CODE, 'Ana'), /been used/);
});

test('an unreachable server says where it looked', async () => {
  const api = new FanServer('http://127.0.0.1:3000', async () => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(api.turn(), /Cannot reach the event server at http:\/\/127\.0\.0\.1:3000/);
});

test('ticket code: the code or the ticket link', () => {
  assert.equal(ticketCodeFrom(CODE), CODE);
  assert.equal(ticketCodeFrom(`  ${CODE.toUpperCase()} `), CODE);
  assert.equal(ticketCodeFrom(`https://fans.example.com/?code=${CODE}`), CODE);
  assert.equal(ticketCodeFrom(`http://localhost:3000/?x=1&code=${CODE}#top`), CODE);
  assert.equal(ticketCodeFrom('hello'), null);
  assert.equal(ticketCodeFrom(CODE.slice(0, -1)), null);
});

test('screens: ticket, missed, queue, turn, thanks', () => {
  assert.equal(screenFor(null), 'ticket');
  assert.equal(screenFor(turn({ status: 'unused' })), 'missed');
  assert.equal(screenFor(turn({ status: 'queued' })), 'queue');
  assert.equal(screenFor(turn({ status: 'called' })), 'turn');
  assert.equal(screenFor(turn({ status: 'live' })), 'turn');
  assert.equal(screenFor(turn({ status: 'used' })), 'thanks');
});

test('the end of the turn: the message or the poll, on this phone\'s clock', () => {
  assert.equal(endsAtHere(0, 0, 500), 0);
  // The server's clock is 500 ms ahead of the phone's.
  assert.equal(endsAtHere(10_000, 0, 500), 9_500);
  assert.equal(endsAtHere(0, 12_000, 500), 11_500);
  assert.equal(endsAtHere(10_000, 12_000, 0), 12_000);
});

test('turn messages count only from the server and for this fan', () => {
  const payload = JSON.stringify({ fan: 'fan-ab12', endsAt: 99_000 });
  assert.equal(endsAtFromMessage({ topic: 'turn', payload }, 'fan-ab12'), 99_000);
  assert.equal(endsAtFromMessage({ topic: 'turn', payload }, 'fan-other'), 0);
  assert.equal(endsAtFromMessage({ topic: 'turn', payload, from: { identity: 'talent' } }, 'fan-ab12'), 0);
  assert.equal(endsAtFromMessage({ topic: 'chat', payload }, 'fan-ab12'), 0);
  assert.equal(endsAtFromMessage({ topic: 'turn', payload: 'not json' }, 'fan-ab12'), 0);
});

test('countdown: waiting, m:ss, then the warning', () => {
  assert.match(countdown(0, 0).text, /starts when both of you are in the room/);
  assert.deepEqual(countdown(75_000, 0), { text: '1:15', warn: false });
  assert.deepEqual(countdown(9_200, 0), { text: '0:10 - time to say goodbye', warn: true });
  assert.deepEqual(countdown(1_000, 5_000), { text: '0:00', warn: true });
});

test('words', () => {
  assert.match(describeError({ code: 'limit_exceeded', message: 'x' }), /room is full/);
  assert.match(describeError({ code: 'device_permission_denied', message: 'x' }), /system settings/);
  assert.equal(describeError(new ServerError('It is not your turn.', 403)), 'It is not your turn.');
});
