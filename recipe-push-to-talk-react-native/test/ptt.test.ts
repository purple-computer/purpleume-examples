import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPushToTalk, isTalking, talkingLine } from '../src/ptt.ts';

function recorder() {
  const calls: boolean[] = [];
  const ptt = createPushToTalk(async (open) => {
    calls.push(open);
  });
  return { ptt, calls };
}

test('press opens, release closes', async () => {
  const { ptt, calls } = recorder();
  ptt.press('button');
  assert.equal(ptt.open, true);
  ptt.release('button');
  assert.equal(ptt.open, false);
  await ptt.settled();
  assert.deepEqual(calls, [true, false]);
});

test('a second press of the same hold changes nothing', async () => {
  const { ptt, calls } = recorder();
  ptt.press('button');
  ptt.press('button');
  await ptt.settled();
  assert.deepEqual(calls, [true]);
});

test('the lock keeps it open after the button is released', async () => {
  const { ptt, calls } = recorder();
  ptt.press('button');
  assert.equal(ptt.toggleLock(), true);
  ptt.release('button');
  assert.equal(ptt.open, true);
  assert.equal(ptt.toggleLock(), false);
  assert.equal(ptt.open, false);
  await ptt.settled();
  assert.deepEqual(calls, [true, false]);
});

test('leaving the foreground lets go of the button and the lock', async () => {
  const { ptt, calls } = recorder();
  ptt.toggleLock();
  ptt.press('button');
  ptt.away();
  assert.equal(ptt.open, false);
  assert.equal(ptt.locked, false);
  await ptt.settled();
  assert.deepEqual(calls, [true, false]);
});

test('the calls run in order even when the first one is slow', async () => {
  const done: boolean[] = [];
  const ptt = createPushToTalk(async (open) => {
    await new Promise((r) => setTimeout(r, open ? 30 : 0));
    done.push(open);
  });
  ptt.press('button');
  ptt.release('button');
  await ptt.settled();
  assert.deepEqual(done, [true, false]);
});

test('a refused unmute goes to onError, and the next call still runs', async () => {
  const errors: unknown[] = [];
  const calls: boolean[] = [];
  const ptt = createPushToTalk(
    async (open) => {
      calls.push(open);
      if (open) throw new Error('forbidden');
    },
    (err) => errors.push(err),
  );
  ptt.press('button');
  ptt.release('button');
  await ptt.settled();
  assert.deepEqual(calls, [true, false]);
  assert.equal(errors.length, 1);
});

test('talking means published and not muted', () => {
  assert.equal(isTalking(undefined), false);
  assert.equal(isTalking({ muted: true }), false);
  assert.equal(isTalking({ muted: false }), true);
});

test('the line names who is talking', () => {
  assert.equal(talkingLine([]), 'Nobody is talking');
  assert.equal(talkingLine(['Ada']), 'Ada is talking');
  assert.equal(talkingLine(['Ada', 'Bea', 'Cy']), 'Ada, Bea and Cy are talking');
});
