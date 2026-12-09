import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { addCaption, EMPTY, parseTranscript, type CaptionState } from '../src/captions';
import { CaptionBar } from '../src/CaptionBar';
import { TranscriptPanel } from '../src/TranscriptPanel';

afterEach(cleanup);

const names: Record<string, string> = { 'user-a': 'Ana', 'user-b': 'Bo' };
const nameOf = (id: string) => names[id] ?? id;

function state(...items: [segment: number, speaker: string, text: string, final: boolean][]): CaptionState {
  return items.reduce(
    (s, [segment, speaker, text, final]) =>
      addCaption(s, parseTranscript({ topic: 'transcript', sentAt: Date.UTC(2026, 0, 1, 9, 0, segment), payload: JSON.stringify({ segment, speaker, text, final }) })!),
    EMPTY,
  );
}

describe('CaptionBar', () => {
  test('shows the last two segments with the speaker name', () => {
    render(<CaptionBar captions={state([1, 'user-a', 'first', true], [2, 'user-b', 'second', true], [3, 'user-a', 'third', false])} nameOf={nameOf} />);
    expect(screen.queryByText('first')).toBeNull();
    expect(screen.getByText('second')).toBeTruthy();
    expect(screen.getByText('third').closest('p')?.className).toBe('partial');
    expect(screen.getByText('Bo')).toBeTruthy();
  });

  test('renders nothing before the first caption', () => {
    const { container } = render(<CaptionBar captions={EMPTY} nameOf={nameOf} />);
    expect(container.innerHTML).toBe('');
  });

  test('text is shown as text, not HTML', () => {
    const { container } = render(<CaptionBar captions={state([1, 'user-a', '<img src=x onerror=alert(1)>', true])} nameOf={nameOf} />);
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('TranscriptPanel', () => {
  test('lists final lines only, with the name once per run of the same speaker', () => {
    const { container } = render(
      <TranscriptPanel captions={state([1, 'user-a', 'one', true], [2, 'user-a', 'two', true], [3, 'user-b', 'three', true], [4, 'user-b', 'partial', false])} nameOf={nameOf} />,
    );
    const items = container.querySelectorAll('li');
    expect(items).toHaveLength(3);
    expect(screen.getAllByText('Ana')).toHaveLength(1);
    expect(screen.queryByText('partial')).toBeNull();
  });
});
