import { describe, expect, test } from 'vitest';

import { decodeChat, encodeChat, shouldSendTyping, TEXT_MAX, TOPICS, TYPING_EVERY_MS, TYPING_SHOWN_MS, typingNow } from '../src/wire';

describe('wire', () => {
  test('each kind of data channel message has its own topic', () => {
    expect(new Set(Object.values(TOPICS)).size).toBe(Object.keys(TOPICS).length);
  });

  test('a chat line goes there and back', () => {
    expect(decodeChat(encodeChat('hello'))).toEqual({ text: 'hello' });
  });

  test('a long line is cut to the limit, and fits in a room message', () => {
    const payload = encodeChat('x'.repeat(TEXT_MAX + 50));
    expect(decodeChat(payload)?.text.length).toBe(TEXT_MAX);
    expect(new TextEncoder().encode(encodeChat('あ'.repeat(TEXT_MAX))).length).toBeLessThanOrEqual(4096);
  });

  test('payloads of the wrong shape are dropped', () => {
    for (const p of ['', 'not json', '42', 'null', '{"text":5}', '{"text":"  "}', JSON.stringify({ text: 'x'.repeat(TEXT_MAX + 1) })]) {
      expect(decodeChat(p)).toBeNull();
    }
  });

  test('typing notices are throttled', () => {
    expect(shouldSendTyping(0, 10_000)).toBe(true);
    expect(shouldSendTyping(10_000, 10_000 + TYPING_EVERY_MS - 1)).toBe(false);
    expect(shouldSendTyping(10_000, 10_000 + TYPING_EVERY_MS)).toBe(true);
  });

  test('who is typing: recent notices of others only', () => {
    const now = 100_000;
    const notices = [
      { identity: 'user-a', at: now - 1000 },
      { identity: 'user-b', at: now - TYPING_SHOWN_MS - 1 },
      { identity: 'user-me', at: now },
      { identity: 'user-b', at: now - TYPING_SHOWN_MS - 500 },
    ];
    expect(typingNow(notices, 'user-me', now)).toEqual(['user-a']);
  });
});
