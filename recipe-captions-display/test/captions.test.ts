import { describe, expect, test } from 'vitest';

import { addCaption, CAPTIONER_IDENTITY, EMPTY, finals, KEEP, latest, parseTranscript, type CaptionState } from '../src/captions';

function msg(payload: object | string, over: { topic?: string; from?: { identity: string }; sentAt?: number } = {}) {
  return { topic: 'transcript', sentAt: 1000, payload: typeof payload === 'string' ? payload : JSON.stringify(payload), ...over };
}

function feed(...messages: ReturnType<typeof msg>[]): CaptionState {
  let s = EMPTY;
  for (const m of messages) {
    const c = parseTranscript(m);
    if (c) s = addCaption(s, c);
  }
  return s;
}

describe('parseTranscript', () => {
  test('reads the documented payload', () => {
    const c = parseTranscript(msg({ segment: '12', text: 'Hello', final: true, speaker: 'user-42', language: 'en' }));
    expect(c).toEqual({ key: 'server/12', text: 'Hello', final: true, speaker: 'user-42', language: 'en', startedAt: 1000 });
  });

  test('accepts your server and the captioning participant only', () => {
    const body = { segment: 1, text: 'hi' };
    expect(parseTranscript(msg(body))).not.toBeNull();
    const fromCaptioner = parseTranscript(msg(body, { from: { identity: CAPTIONER_IDENTITY } }));
    expect(fromCaptioner?.speaker).toBe(CAPTIONER_IDENTITY);
    expect(fromCaptioner?.key).toBe('captioner/1');
    expect(parseTranscript(msg(body, { from: { identity: 'user-1' } }))).toBeNull();
  });

  test('other topics and malformed payloads are dropped', () => {
    expect(parseTranscript(msg({ segment: 1, text: 'hi' }, { topic: 'chat' }))).toBeNull();
    expect(parseTranscript(msg('not json'))).toBeNull();
    expect(parseTranscript(msg({ text: 'no segment' }))).toBeNull();
    expect(parseTranscript(msg({ segment: 1, text: 5 }))).toBeNull();
    expect(parseTranscript(msg('null'))).toBeNull();
    expect(parseTranscript(msg({ segment: 1, text: 'x'.repeat(5000) }))?.text.length).toBe(1000);
  });
});

describe('addCaption', () => {
  test('partial text is replaced in place, then frozen by final', () => {
    const s = feed(
      msg({ segment: 'a', text: 'Good' }, { sentAt: 1 }),
      msg({ segment: 'a', text: 'Good morning' }, { sentAt: 2 }),
      msg({ segment: 'a', text: 'Good morning, all', final: true }, { sentAt: 3 }),
      msg({ segment: 'a', text: 'late partial' }, { sentAt: 4 }),
    );
    expect(s.order).toEqual(['server/a']);
    expect(s.byKey['server/a']).toMatchObject({ text: 'Good morning, all', final: true, startedAt: 1 });
  });

  test('the caption bar shows the last two segments, the transcript only final ones', () => {
    const s = feed(
      msg({ segment: 1, text: 'one', final: true }),
      msg({ segment: 2, text: 'two', final: true }),
      msg({ segment: 3, text: 'thr' }),
    );
    expect(latest(s).map((c) => c.text)).toEqual(['two', 'thr']);
    expect(finals(s).map((c) => c.text)).toEqual(['one', 'two']);
  });

  test('the same segment from two senders stays two lines', () => {
    const s = feed(msg({ segment: 1, text: 'a' }), msg({ segment: 1, text: 'b' }, { from: { identity: CAPTIONER_IDENTITY } }));
    expect(s.order).toHaveLength(2);
  });

  test('an unchanged update returns the same state, so React does not rerender', () => {
    const s = feed(msg({ segment: 1, text: 'same' }));
    expect(addCaption(s, parseTranscript(msg({ segment: 1, text: 'same' }))!)).toBe(s);
  });

  test(`keeps at most ${KEEP} lines in a long call`, () => {
    let s = EMPTY;
    for (let i = 0; i < KEEP + 20; i++) s = addCaption(s, parseTranscript(msg({ segment: i, text: `line ${i}`, final: true }))!);
    expect(s.order).toHaveLength(KEEP);
    expect(finals(s)[0].text).toBe('line 20');
    expect(Object.keys(s.byKey)).toHaveLength(KEEP);
  });
});
