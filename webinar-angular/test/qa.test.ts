import { describe, expect, test } from 'vitest';

import { addOnce, applyVotes, byVotes, parseQuestion, parseStage, parseVotes, type StageQuestion } from '../src/app/qa.ts';

describe('messages from the room', () => {
  test('a question is keyed by the sender the server reports', () => {
    expect(parseQuestion('{"id":"q1","text":" Slides? "}', 'attendee-a1', 'Ann')).toEqual({ key: 'attendee-a1:q1', text: 'Slides?', asker: 'Ann' });
  });

  test('malformed questions, and questions from a presenter, are dropped', () => {
    for (const payload of ['not json', '{"id":"q1"}', '{"id":"../x","text":"hi"}', '{"id":"q1","text":"   "}', 'null']) {
      expect(parseQuestion(payload, 'attendee-a1', 'Ann')).toBeNull();
    }
    expect(parseQuestion('{"id":"q1","text":"hi"}', 'presenter-p1', 'Pia')).toBeNull();
    expect(parseQuestion(JSON.stringify({ id: 'q1', text: 'x'.repeat(400) }), 'attendee-a1', 'Ann')?.text).toHaveLength(300);
  });

  test('stage questions and vote counts', () => {
    expect(parseStage('{"key":"attendee-a1:q1","text":"Hi","asker":"Ann","votes":0,"at":5}')).toEqual({ key: 'attendee-a1:q1', text: 'Hi', asker: 'Ann', votes: 0, at: 5 });
    expect(parseStage('{"key":1}')).toBeNull();
    expect(parseVotes('{"key":"k","votes":3}')).toEqual({ key: 'k', votes: 3 });
    expect(parseVotes('{"key":"k","votes":"3"}')).toBeNull();
  });
});

describe('the list on stage', () => {
  const q = (key: string, votes: number, at: number): StageQuestion => ({ key, text: key, asker: 'A', votes, at });

  test('a question is added once', () => {
    const list = addOnce([q('a', 0, 1)], q('a', 0, 1));
    expect(list).toHaveLength(1);
    expect(addOnce(list, q('b', 0, 2))).toHaveLength(2);
  });

  test('vote counts only grow: a late, smaller count is ignored', () => {
    const list = applyVotes(applyVotes([q('a', 0, 1)], { key: 'a', votes: 3 }), { key: 'a', votes: 2 });
    expect(list[0].votes).toBe(3);
  });

  test('most votes first, then the newest', () => {
    expect(byVotes([q('a', 1, 1), q('b', 3, 2), q('c', 1, 5)]).map((x: StageQuestion) => x.key)).toEqual(['b', 'c', 'a']);
  });
});
