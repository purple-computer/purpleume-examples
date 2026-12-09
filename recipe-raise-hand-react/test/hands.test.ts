// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { handsReducer, isHost, parseHand, TOPIC, type Hand, type HandEvent } from '../src/hands';

const GUEST_A = 'guest-00000000-0000-4000-8000-00000000000a';
const GUEST_B = 'guest-00000000-0000-4000-8000-00000000000b';
const HOST = 'host-00000000-0000-4000-8000-0000000000aa';

function msg(payload: unknown, from: string | undefined, sentAt = 1_000_000, topic = TOPIC): { type: 'message'; event: HandEvent } {
  return { type: 'message', event: { topic, payload: JSON.stringify(payload), from: from ? { identity: from } : undefined, sentAt } };
}
function run(...actions: Parameters<typeof handsReducer>[1][]): readonly Hand[] {
  return actions.reduce(handsReducer, [] as readonly Hand[]);
}

describe('parseHand', () => {
  test('accepts the shapes of the protocol and nothing else', () => {
    expect(parseHand('{"up":true}')).toEqual({ up: true });
    expect(parseHand('{"up":true,"since":5}')).toEqual({ up: true, since: 5 });
    expect(parseHand('{"up":false}')).toEqual({ up: false });
    expect(parseHand(`{"lower":"${GUEST_A}"}`)).toEqual({ lower: GUEST_A });
    expect(parseHand('{"lowerAll":true}')).toEqual({ lowerAll: true });
    expect(parseHand('{"hello":true}')).toEqual({ hello: true });
    expect(parseHand('not json')).toBeNull();
    expect(parseHand('null')).toBeNull();
    expect(parseHand('{"up":"yes"}')).toBeNull();
    expect(parseHand(JSON.stringify({ lower: 'x'.repeat(200) }))).toBeNull();
  });

  test('hosts are identities that start with host-', () => {
    expect(isHost(HOST)).toBe(true);
    expect(isHost(GUEST_A)).toBe(false);
    expect(isHost(undefined)).toBe(false);
  });
});

describe('handsReducer', () => {
  test('orders hands by the time the server accepted them', () => {
    const hands = run(msg({ up: true }, GUEST_B, 2000), msg({ up: true }, GUEST_A, 1000));
    expect(hands.map((h) => h.identity)).toEqual([GUEST_A, GUEST_B]);
  });

  test('a second raise keeps the first place, and lowering removes the hand', () => {
    const hands = run(msg({ up: true }, GUEST_A, 1000), msg({ up: true }, GUEST_B, 2000), msg({ up: true }, GUEST_A, 3000));
    expect(hands).toEqual([
      { identity: GUEST_A, at: 1000 },
      { identity: GUEST_B, at: 2000 },
    ]);
    expect(handsReducer(hands, msg({ up: false }, GUEST_A)).map((h) => h.identity)).toEqual([GUEST_B]);
  });

  test('only hosts and your server lower other people', () => {
    const up = run(msg({ up: true }, GUEST_A, 1000), msg({ up: true }, GUEST_B, 2000));
    expect(handsReducer(up, msg({ lower: GUEST_A }, GUEST_B))).toBe(up);
    expect(handsReducer(up, msg({ lowerAll: true }, GUEST_B))).toBe(up);
    expect(handsReducer(up, msg({ lower: GUEST_A }, HOST)).map((h) => h.identity)).toEqual([GUEST_B]);
    expect(handsReducer(up, msg({ lower: GUEST_A }, undefined)).map((h) => h.identity)).toEqual([GUEST_B]);
    expect(handsReducer(up, msg({ lowerAll: true }, HOST))).toEqual([]);
  });

  test('the answer to hello keeps its place, within a day', () => {
    const now = 100_000_000;
    const hands = run(msg({ up: true }, GUEST_B, now - 1000), msg({ up: true, since: now - 5000 }, GUEST_A, now));
    expect(hands.map((h) => h.identity)).toEqual([GUEST_A, GUEST_B]);
    // A time from the future or from long ago falls back to sentAt.
    expect(run(msg({ up: true, since: now + 1 }, GUEST_A, now))[0].at).toBe(now);
    expect(run(msg({ up: true, since: now - 2 * 86_400_000 }, GUEST_A, now))[0].at).toBe(now);
  });

  test('other topics, a server raise and malformed payloads change nothing', () => {
    const empty: readonly Hand[] = [];
    expect(handsReducer(empty, msg({ up: true }, GUEST_A, 1, 'chat'))).toBe(empty);
    expect(handsReducer(empty, msg({ up: true }, undefined))).toBe(empty);
    expect(handsReducer(empty, { type: 'message', event: { topic: TOPIC, payload: '{', sentAt: 1 } })).toBe(empty);
  });

  test('local raise, lower and clear', () => {
    const hands = run({ type: 'raise', identity: GUEST_A, at: 5 }, { type: 'raise', identity: GUEST_B, at: 6 });
    expect(handsReducer(hands, { type: 'lower', identity: GUEST_A })).toEqual([{ identity: GUEST_B, at: 6 }]);
    expect(handsReducer(hands, { type: 'lower', identity: 'nobody' })).toBe(hands);
    expect(handsReducer(hands, { type: 'clear' })).toEqual([]);
  });
});
