import { describe, expect, test } from 'vitest';

import { decodeSignal, encodeSignal, TEXT_MAX, typeFitsTopic } from '../src/signal';
import { roleOf } from '../src/session';

describe('signals as messages', () => {
  test('round trip, length cap, bad payloads dropped', () => {
    expect(decodeSignal(encodeSignal('hello'))).toEqual({ text: 'hello' });
    expect(decodeSignal(encodeSignal('x'.repeat(TEXT_MAX + 3)))?.text).toHaveLength(TEXT_MAX);
    for (const bad of ['hello', 'null', '{}', '{"text":1}', '{"text":" "}']) expect(decodeSignal(bad)).toBeNull();
  });

  test('which Vonage signal types can stay as topics', () => {
    expect(typeFitsTopic('chat')).toBe(true);
    expect(typeFitsTopic('hand.raised')).toBe(true);
    expect(typeFitsTopic('needs space')).toBe(false);
    expect(typeFitsTopic('x'.repeat(65))).toBe(false);
  });

  test('roleOf reads the metadata that replaced connection data', () => {
    expect(roleOf('{"role":"moderator"}')).toBe('moderator');
    expect(roleOf('{"role":"subscriber"}')).toBe('subscriber');
    expect(roleOf('{"role":"admin"}')).toBeUndefined();
    expect(roleOf('oops')).toBeUndefined();
    expect(roleOf(undefined)).toBeUndefined();
  });
});
