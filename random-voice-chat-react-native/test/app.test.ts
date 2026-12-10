import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ServerError, VoiceServer, type MatchAnswer } from '../src/api.ts';
import { createCallStore, PEER_TIMEOUT_MS, RETURN_TIMEOUT_MS, strangerLeft, type CallRoom } from '../src/call.ts';

type Call = { url: string; method: string; credentials: string };

function server(status: number, body: unknown) {
  const calls: Call[] = [];
  const api = new VoiceServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, method: init.method, credentials: init.credentials });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  });
  return { api, calls };
}

test('every request is a POST that carries the cookie', async () => {
  const { api, calls } = server(200, { status: 'waiting', token: 't' });
  await api.match();
  await api.token();
  await api.leave();
  await api.report();
  assert.deepEqual(
    calls.map((c) => [c.url.replace('http://127.0.0.1:3000', ''), c.method, c.credentials]),
    [
      ['/api/match', 'POST', 'include'],
      ['/api/token', 'POST', 'include'],
      ['/api/leave', 'POST', 'include'],
      ['/api/report', 'POST', 'include'],
    ],
  );
});

test('match: waiting, matched with the nickname and colour, banned, slow', async () => {
  assert.deepEqual(await server(200, { status: 'waiting' }).api.match(), { status: 'waiting' });
  assert.deepEqual(await server(200, { status: 'matched', token: 'tok', nickname: 'Calm Otter', colour: '#1971c2' }).api.match(), {
    status: 'matched',
    token: 'tok',
    nickname: 'Calm Otter',
    colour: '#1971c2',
  });
  assert.deepEqual(await server(403, { status: 'banned' }).api.match(), { status: 'banned' });
  assert.deepEqual(await server(429, { error: 'slow down' }).api.match(), { status: 'slow' });
  // A matched answer without a token is not a match.
  assert.deepEqual(await server(200, { status: 'matched' }).api.match(), { status: 'waiting' });
  await assert.rejects(server(500, { error: 'Set PURPLEUME_API_SECRET (see .env.example).' }).api.match(), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.match(err.message, /PURPLEUME_API_SECRET/);
    return true;
  });
});

test('an unreachable server says where it looked; leave never throws', async () => {
  const api = new VoiceServer('http://127.0.0.1:3000', async () => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(api.match(), /Cannot reach the server at http:\/\/127\.0\.0\.1:3000/);
  await api.leave();
});

test('why the stranger is gone', () => {
  assert.equal(strangerLeft('left'), 'The stranger left.');
  assert.equal(strangerLeft(undefined), 'The stranger left.');
  assert.equal(strangerLeft('banned'), 'The stranger was removed.');
  assert.equal(strangerLeft('timeout'), null);
  assert.equal(strangerLeft('reconnect'), null);
});

// A stand-in room: listeners by event name, and what the store did with it.
class FakeRoom implements CallRoom {
  remoteParticipants = new Map<string, unknown>();
  listeners = new Map<string, ((e: unknown) => void)[]>();
  sent: { payload: string; topic: string }[] = [];
  published = 0;
  mutedCalls: boolean[] = [];
  disconnected = 0;
  localParticipant = {
    publishMicrophone: async () => {
      this.published++;
    },
    setMuted: async (_source: 'microphone', muted: boolean) => {
      this.mutedCalls.push(muted);
    },
  };
  on(event: string, listener: (e: unknown) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }
  emit(event: string, payload: unknown) {
    for (const l of this.listeners.get(event) ?? []) l(payload);
  }
  async disconnect() {
    this.disconnected++;
  }
  async sendMessage(payload: string, options: { topic: string }) {
    this.sent.push({ payload, topic: options.topic });
    return { recipients: 1 };
  }
}

/** A store with a scripted server, and timers that wait until released. */
function harness(answers: MatchAnswer[], opts: { allow?: boolean; report?: boolean } = {}) {
  const rooms: FakeRoom[] = [];
  const log: string[] = [];
  const waits: { ms: number; release: () => void }[] = [];
  const store = createCallStore({
    server: {
      match: async () => {
        log.push('match');
        return answers.shift() ?? { status: 'waiting' };
      },
      token: async () => 'fresh',
      leave: async () => void log.push('leave'),
      report: async () => {
        log.push('report');
        return opts.report ?? true;
      },
    },
    connect: async (token) => {
      log.push(`connect ${token}`);
      const r = new FakeRoom();
      rooms.push(r);
      return r;
    },
    allowMicrophone: async () => opts.allow ?? true,
    sleep: (ms) => new Promise<void>((release) => waits.push({ ms, release })),
    now: () => 1000,
  });
  return { store, rooms, log, waits };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
/** Talk, until the call waits for the stranger (that wait is never released here). */
async function start(h: { store: { getState(): { talk(): Promise<void> } } }) {
  void h.store.getState().talk();
  for (let i = 0; i < 5; i++) await flush();
}
const matched = (token = 'tok'): MatchAnswer => ({ status: 'matched', token, nickname: 'Calm Otter', colour: '#1971c2' });

test('talk: waits, is matched, connects and publishes the microphone', async () => {
  const h = harness([{ status: 'waiting' }, matched()]);
  void h.store.getState().talk();
  await flush();
  assert.equal(h.store.getState().phase, 'searching');
  h.waits.shift()!.release(); // the one-second wait between two matches
  await flush();
  await flush();
  assert.deepEqual(h.log, ['match', 'match', 'connect tok']);
  assert.equal(h.rooms[0].published, 1);
  assert.deepEqual(h.store.getState().me, { nickname: 'Calm Otter', colour: '#1971c2' });
  assert.equal(h.store.getState().phase, 'connecting');
  h.rooms[0].remoteParticipants.set('stranger', {});
  h.rooms[0].emit('participantJoined', {});
  assert.equal(h.store.getState().phase, 'talking');
  // The wait for the stranger to show up is the last thing connect does.
  assert.equal(h.waits.at(-1)!.ms, PEER_TIMEOUT_MS);
});

test('talk without the microphone permission stops with a note', async () => {
  const h = harness([], { allow: false });
  await h.store.getState().talk();
  assert.equal(h.store.getState().phase, 'stopped');
  assert.match(h.store.getState().note, /Allow the microphone/);
  assert.deepEqual(h.log, []);
});

test('banned: stops and says why', async () => {
  const h = harness([{ status: 'banned' }]);
  await h.store.getState().talk();
  assert.equal(h.store.getState().phase, 'stopped');
  assert.match(h.store.getState().note, /reported/);
});

test('the stranger leaves: hang up, tell the server, search again', async () => {
  const h = harness([matched('a')]);
  await start(h);
  const r = h.rooms[0];
  r.emit('participantLeft', { reason: 'left' });
  await flush();
  assert.equal(r.disconnected, 1);
  assert.ok(h.log.includes('leave'));
  assert.equal(h.store.getState().phase, 'searching');
  assert.equal(h.store.getState().note, 'The stranger left.');
});

test('the stranger\'s network drops: wait for them before moving on', async () => {
  const h = harness([matched('a')]);
  await start(h);
  const r = h.rooms[0];
  r.emit('participantLeft', { reason: 'timeout' });
  assert.equal(h.store.getState().away, true);
  assert.equal(r.disconnected, 0);
  const wait = h.waits.find((w) => w.ms === RETURN_TIMEOUT_MS)!;
  wait.release(); // they did not come back
  await flush();
  await flush();
  assert.equal(r.disconnected, 1);
  assert.equal(h.store.getState().note, 'The stranger did not come back.');
});

test('kicked (reported): stop, do not search again', async () => {
  const h = harness([matched('a')]);
  await start(h);
  h.rooms[0].emit('disconnected', { reason: 'kicked' });
  await flush();
  assert.equal(h.store.getState().phase, 'stopped');
  assert.match(h.store.getState().note, /removed from the call/);
});

test('report: the server is told, then the next stranger', async () => {
  const h = harness([matched('a')]);
  await start(h);
  await h.store.getState().report();
  assert.ok(h.log.includes('report'));
  assert.equal(h.store.getState().note, 'Thank you. The stranger you reported was removed.');
  assert.equal(h.rooms[0].disconnected, 1);
});

test('mute and reactions', async () => {
  const h = harness([matched('a')]);
  await start(h);
  const r = h.rooms[0];
  await h.store.getState().toggleMute();
  await h.store.getState().toggleMute();
  assert.deepEqual(r.mutedCalls, [true, false]);
  await h.store.getState().react('👋');
  await h.store.getState().react('<script>'); // not one of the five: not sent
  assert.deepEqual(r.sent, [{ payload: '👋', topic: 'reaction' }]);
  r.emit('message', { topic: 'reaction', payload: '😂', from: { identity: 'x' } });
  r.emit('message', { topic: 'reaction', payload: 'spam', from: { identity: 'x' } });
  r.emit('message', { topic: 'chat', payload: '😂', from: { identity: 'x' } });
  assert.deepEqual(
    h.store.getState().reactions.map((x) => [x.emoji, x.mine]),
    [
      ['👋', true],
      ['😂', false],
    ],
  );
});

test('stop: out of the call and the queue', async () => {
  const h = harness([matched('a')]);
  await start(h);
  await h.store.getState().stop();
  assert.equal(h.store.getState().phase, 'stopped');
  assert.equal(h.store.getState().room, null);
  assert.equal(h.rooms[0].disconnected, 1);
});
