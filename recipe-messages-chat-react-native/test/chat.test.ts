import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  appendLine,
  canSend,
  CHAT_TOPIC,
  composerHint,
  draftError,
  lineFromMessage,
  markLine,
  MAX_BYTES,
  utf8Length,
  type ChatLine,
} from '../src/chat.ts';

const line = (id: string, status: ChatLine['status'] = 'received'): ChatLine => ({ id, from: 'Ada', text: id, at: 0, mine: false, status });

test('the limit counts UTF-8 bytes, not characters', () => {
  assert.equal(utf8Length('abc'), 3);
  assert.equal(utf8Length('é'), 2);
  assert.equal(utf8Length('日本'), 6);
  assert.equal(utf8Length('😀'), 4);
  assert.equal(draftError('a'.repeat(MAX_BYTES)), undefined);
  assert.equal(draftError('a'.repeat(MAX_BYTES + 1)), `At most ${MAX_BYTES} bytes`);
  assert.equal(draftError('日'.repeat(1366)), `At most ${MAX_BYTES} bytes`);
});

test('an empty or blank draft cannot be sent', () => {
  assert.equal(draftError(''), 'Type a message');
  assert.equal(draftError('   '), 'Type a message');
  assert.equal(draftError('hello'), undefined);
});

test('only the newest lines are kept', () => {
  let lines: ChatLine[] = [];
  for (let i = 0; i < 5; i++) lines = appendLine(lines, line(String(i)), 3);
  assert.deepEqual(lines.map((l) => l.id), ['2', '3', '4']);
});

test('sending, then sent or not sent, changes that line only', () => {
  const lines = [line('a'), line('b', 'sending')];
  const sent = markLine(lines, 'b', 'sent');
  assert.equal(sent[1].status, 'sent');
  assert.equal(sent[0], lines[0]);
  assert.equal(markLine(lines, 'b', 'failed')[1].status, 'failed');
});

test('a message on the chat topic becomes a line with the sender name', () => {
  const l = lineFromMessage(
    { payload: 'hi', topic: CHAT_TOPIC, from: { sid: 'pa_1', identity: 'guest-1' }, participant: { name: 'Bea' } as never, sentAt: 1 },
    'x',
  );
  assert.deepEqual(l, { id: 'x', from: 'Bea', text: 'hi', at: 1, mine: false, status: 'received' });
});

test('without a name the identity, without a sender the server', () => {
  assert.equal(lineFromMessage({ payload: 'hi', topic: CHAT_TOPIC, from: { sid: 'pa_1', identity: 'guest-1' }, sentAt: 1 }, 'x')?.from, 'guest-1');
  assert.equal(lineFromMessage({ payload: 'hi', topic: CHAT_TOPIC, sentAt: 1 }, 'x')?.from, 'Server');
});

test('other topics are not chat lines', () => {
  assert.equal(lineFromMessage({ payload: '{}', topic: 'hand', sentAt: 1 }, 'x'), undefined);
  assert.equal(lineFromMessage({ payload: 'hi', sentAt: 1 }, 'x'), undefined);
});

test('the composer is enabled while messages are open and the token allows sending', () => {
  assert.equal(canSend('open', true), true);
  assert.equal(canSend('open', false), false);
  assert.equal(canSend('connecting', true), false);
  assert.equal(canSend('unavailable', true), false);
});

test('the composer says why it is disabled', () => {
  assert.equal(composerHint('connecting', true), 'Connecting the chat...');
  assert.equal(composerHint('open', false), 'Your token does not allow sending messages');
  assert.equal(composerHint('unavailable', true), 'Chat is not offered in this room');
  assert.equal(composerHint('off', true), 'Chat is off');
  assert.equal(composerHint('open', true), 'Message everyone in the call');
});
