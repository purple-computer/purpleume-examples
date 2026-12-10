import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FanServer, ServerError, type Turn } from '../src/api.ts';
import { countdown, endsAtHere, endsAtOfMessage, screenOf, ticketCodeFrom } from '../src/turn.ts';

type Call = { url: string; method: string; credentials: string; body?: unknown };

function server(status: number, answer: unknown) {
  const calls: Call[] = [];
  const api = new FanServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, method: init.method, credentials: init.credentials, body: init.body ? JSON.parse(init.body) : undefined });
    return { ok: status >= 200 && status < 300, status, json: async () => answer };
  });
  return { api, calls };
}

const CODE = '0f8fad5b-d9cb-469f-a165-70867728950e';
const turn = (t: Partial<Turn>): Turn => ({ status: 'queued', name: 'Ada', position: 1, turnSeconds: 60, endsAt: 0, now: 0, ...t });

test('redeem posts the code and the name; turn and token carry the cookie', async () => {
  const { api, calls } = server(200, { ok: true, token: 'tok', status: 'queued' });
  await api.redeem(CODE, 'Ada');
  await api.turn();
  assert.equal(await api.token(), 'tok');
  assert.deepEqual(
    calls.map((c) => [c.url, c.method, c.credentials, c.body]),
    [
      ['http://127.0.0.1:3000/api/redeem', 'POST', 'include', { code: CODE, name: 'Ada' }],
      ['http://127.0.0.1:3000/api/turn', 'GET', 'include', undefined],
      ['http://127.0.0.1:3000/api/token', 'POST', 'include', {}],
    ],
  );
});

test('turn: null when the server does not know the ticket, an error otherwise', async () => {
  assert.equal(await server(401, { error: 'redeem a ticket first' }).api.turn(), null);
  await assert.rejects(server(500, { error: 'Set PURPLEUME_API_SECRET' }).api.turn(), ServerError);
});

test('token: not your turn is an error with the server message', async () => {
  await assert.rejects(server(403, { error: 'It is not your turn.' }).api.token(), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 403);
    assert.equal(err.message, 'It is not your turn.');
    return true;
  });
});

test('the ticket code from a code, the web ticket link or the app link', () => {
  assert.equal(ticketCodeFrom(CODE), CODE);
  assert.equal(ticketCodeFrom(`https://meet.example.com/?code=${CODE}`), CODE);
  assert.equal(ticketCodeFrom(`fanmeeting://?code=${CODE.toUpperCase()}`), CODE);
  assert.equal(ticketCodeFrom('hello'), null);
});

test('which screen a turn means', () => {
  assert.equal(screenOf(null), 'ticket');
  assert.equal(screenOf(turn({ status: 'unused' })), 'ticket');
  assert.equal(screenOf(turn({ status: 'queued' })), 'queued');
  assert.equal(screenOf(turn({ status: 'called' })), 'call');
  assert.equal(screenOf(turn({ status: 'live' })), 'call');
  assert.equal(screenOf(turn({ status: 'used' })), 'thanks');
});

test('the end time: the later of the poll and the message, on the phone clock', () => {
  assert.equal(endsAtHere(0, 0, 500), 0);
  assert.equal(endsAtHere(10_000, 0, 500), 9_500);
  assert.equal(endsAtHere(0, 12_000, -1_000), 13_000);
  assert.equal(endsAtHere(10_000, 12_000, 0), 12_000);
});

test('the end time in the server message', () => {
  assert.equal(endsAtOfMessage('{"endsAt":1765000000000}'), 1765000000000);
  assert.equal(endsAtOfMessage('{"endsAt":"soon"}'), 0);
  assert.equal(endsAtOfMessage('hello'), 0);
});

test('the countdown', () => {
  assert.match(countdown(0, 0), /starts when both of you are in the room/);
  assert.equal(countdown(65_000, 0), '1:05');
  assert.equal(countdown(9_100, 0), '0:10 - time to say goodbye');
  assert.equal(countdown(1_000, 5_000), '0:00');
});
