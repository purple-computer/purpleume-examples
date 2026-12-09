// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { addFloating, Cooldown, COOLDOWN_MS, countRecent, dropExpired, encodeReaction, FLOAT_MS, MAX_FLOATING, parseReaction, REACTIONS, type Floating } from '../src/reactions';

describe('reactions', () => {
  test('a reaction goes out as a short JSON payload and comes back as the same entry', () => {
    expect(encodeReaction('clap')).toBe('{"r":"clap"}');
    expect(parseReaction('{"r":"clap"}')?.emoji).toBe('\u{1F44F}');
    expect(() => encodeReaction('<img>')).toThrow();
  });

  test('anything that is not one of ours is dropped', () => {
    expect(parseReaction('{"r":"<img src=x onerror=alert(1)>"}')).toBeNull();
    expect(parseReaction('{"r":"toString"}')).toBeNull();
    expect(parseReaction('{"r":"__proto__"}')).toBeNull();
    expect(parseReaction('clap')).toBeNull();
    expect(parseReaction('null')).toBeNull();
    expect(parseReaction(`{"r":"clap","pad":"${'x'.repeat(100)}"}`)).toBeNull();
    expect(parseReaction(undefined)).toBeNull();
  });

  test('one reaction per sender per cooldown, counted per sender', () => {
    const c = new Cooldown();
    expect(c.allow('ana', 1000)).toBe(true);
    expect(c.allow('ana', 1000 + COOLDOWN_MS - 1)).toBe(false);
    expect(c.allow('bo', 1000)).toBe(true);
    expect(c.allow('ana', 1000 + COOLDOWN_MS)).toBe(true);
  });

  test('the floating list is capped and expires', () => {
    let list: readonly Floating[] = [];
    for (let i = 0; i < MAX_FLOATING + 5; i++) list = addFloating(list, { id: i, identity: 'a', reaction: REACTIONS[0], at: i });
    expect(list).toHaveLength(MAX_FLOATING);
    expect(list[0].id).toBe(5);
    const fresh = addFloating([], { id: 1, identity: 'a', reaction: REACTIONS[0], at: 1000 });
    expect(dropExpired(fresh, 1000 + FLOAT_MS - 1)).toBe(fresh);
    expect(dropExpired(fresh, 1000 + FLOAT_MS)).toEqual([]);
  });

  test('counts cover the last minute, in the order of the buttons', () => {
    const log = [
      { code: 'heart', at: 0 },
      { code: 'clap', at: 50_000 },
      { code: 'clap', at: 55_000 },
      { code: 'heart', at: 59_000 },
    ];
    expect(countRecent(log, 60_000).map((c) => [c.reaction.code, c.count])).toEqual([
      ['clap', 2],
      ['heart', 1],
    ]);
  });
});
