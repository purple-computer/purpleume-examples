// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { play, steps } from '../scripts/captions.mjs';

describe('npm run captions', () => {
  test('a line goes out word by word, final at the end', () => {
    expect(steps('a b c')).toEqual([
      { text: 'a', final: false },
      { text: 'a b', final: false },
      { text: 'a b c', final: true },
    ]);
  });

  test('sends transcript messages with one segment per line', async () => {
    const sent = [];
    const client = { rooms: { sendMessage: async (room, req) => void sent.push({ room, ...req }) } };
    const n = await play(client, 'captions-demo', { speaker: 'user-a', lines: ['hi there', 'bye'], wait: async () => {}, first: 7 });
    expect(n).toBe(3);
    expect(sent.every((m) => m.room === 'captions-demo' && m.topic === 'transcript')).toBe(true);
    const payloads = sent.map((m) => JSON.parse(m.payload));
    expect(payloads.map((p) => [p.segment, p.text, p.final])).toEqual([
      ['7-0', 'hi', false],
      ['7-0', 'hi there', true],
      ['7-1', 'bye', true],
    ]);
    expect(payloads[0].speaker).toBe('user-a');
  });
});
