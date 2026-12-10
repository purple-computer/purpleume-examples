import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ChatLog, requestText, signal, ticketFrom } from '../src/live.ts';

const ticket = `eyJyb29tIjoibGl2ZS0xIn0.${'B'.repeat(43)}`;

test('the ticket from a link or pasted', () => {
  assert.equal(ticketFrom(`livetour://ticket#${ticket}`), ticket);
  assert.equal(ticketFrom(` ${ticket}\n`), ticket);
  assert.equal(ticketFrom('livetour://ticket'), undefined);
  assert.equal(ticketFrom('hello'), undefined);
  assert.equal(ticketFrom(undefined), undefined);
});

test('requests are known ids only', () => {
  assert.equal(requestText('menu'), 'Show the menu');
  assert.equal(requestText('constructor'), undefined);
  assert.equal(requestText('Give me a refund'), undefined);
});

test('the chat keeps the newest lines as one line of text each', () => {
  const log = new ChatLog(3);
  log.add('Viv', 'hello\nthere');
  log.add('Viv', '   ');
  log.add('Rita', 'x'.repeat(300));
  log.add('Ann', 'a');
  const lines = log.add('Ben', 'b', true);
  assert.deepEqual(lines.map((l) => [l.who, l.text.length, l.request]), [
    ['Rita', 200, false],
    ['Ann', 1, false],
    ['Ben', 1, true],
  ]);
  assert.equal(new ChatLog().add('Viv', 'hello\nthere')[0].text, 'hello there');
});

test('the signal indicator', () => {
  assert.equal(signal('good', false).text, 'Live');
  assert.equal(signal('lost', false).text, 'Weak signal');
  assert.equal(signal('good', true).text, 'Reconnecting');
});
