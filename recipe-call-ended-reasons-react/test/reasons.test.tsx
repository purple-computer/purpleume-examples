import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { EndScreenView } from '../src/EndScreenView';
import { endedPath, endNote, endScreen, leftNotice } from '../src/reasons';

afterEach(cleanup);

describe('endScreen', () => {
  test('Rejoin only where joining again can work', () => {
    const rejoin = Object.fromEntries(
      ['client_initiated', 'kicked', 'room_closed', 'replaced', 'forbidden', 'unauthorized', 'reconnect_failed', 'region_at_capacity', 'something_new'].map((r) => [r, endScreen(r).rejoin]),
    );
    expect(rejoin).toEqual({
      client_initiated: true,
      kicked: false,
      room_closed: false,
      replaced: false,
      forbidden: false,
      unauthorized: true,
      reconnect_failed: true,
      region_at_capacity: true,
      something_new: true,
    });
  });

  test('error.reason tells moderation and bans from a host', () => {
    expect(endScreen('kicked', 'moderation').detail).toMatch(/moderation/);
    expect(endScreen('kicked', 'banned').detail).toMatch(/cannot join/);
    expect(endScreen('kicked').detail).toBe('A host removed you.');
    expect(endScreen('forbidden', 'spending_limit').detail).toBe('Reason: spending_limit.');
    expect(endScreen('something_new').detail).toBe('Reason: something_new.');
  });

  test("your server's sentence replaces the default one", () => {
    expect(endScreen('kicked', undefined, 'See you next time.').detail).toBe('See you next time.');
  });
});

describe('endNote', () => {
  test("only your server's messages on the topic count", () => {
    expect(endNote({ topic: 'end-reason', payload: '{"text":" Bye "}' })).toBe('Bye');
    expect(endNote({ topic: 'end-reason', payload: '{"text":"fake"}', from: { identity: 'guest-1' } })).toBeNull();
    expect(endNote({ topic: 'chat', payload: '{"text":"x"}' })).toBeNull();
    expect(endNote({ topic: 'end-reason', payload: 'not json' })).toBeNull();
    expect(endNote({ topic: 'end-reason', payload: `{"text":"${'x'.repeat(400)}"}` })?.length).toBe(300);
  });
});

test('leftNotice and endedPath', () => {
  expect(leftNotice('Bo', 'kicked')).toBe('Bo was removed');
  expect(leftNotice('Bo', 'timeout')).toBe('Bo lost their connection');
  expect(leftNotice('Bo', undefined)).toBe('Bo left');
  expect(endedPath('kicked', 'banned')).toBe('/ended?reason=kicked&why=banned');
  expect(endedPath('room_closed')).toBe('/ended?reason=room_closed');
  expect(endedPath('kicked', 'kicked')).toBe('/ended?reason=kicked');
});

describe('EndScreenView', () => {
  test('shows Rejoin for a lost connection and calls back', () => {
    const onRejoin = vi.fn();
    render(<EndScreenView reason="reconnect_failed" note={null} canRejoin onRejoin={onRejoin} onHome={() => {}} />);
    expect(screen.getByRole('heading').textContent).toBe('The connection was lost');
    fireEvent.click(screen.getByText('Rejoin'));
    expect(onRejoin).toHaveBeenCalled();
  });

  test('no Rejoin after a removal, and the sentence from the server', () => {
    render(<EndScreenView reason="kicked" note="Please keep your camera on next time." canRejoin onRejoin={() => {}} onHome={() => {}} />);
    expect(screen.queryByText('Rejoin')).toBeNull();
    expect(screen.getByText('Please keep your camera on next time.')).toBeTruthy();
  });

  test('after a refresh the page cannot rejoin, and offers to join again', () => {
    render(<EndScreenView reason="client_initiated" note={null} canRejoin={false} onRejoin={() => {}} onHome={() => {}} />);
    expect(screen.queryByText('Rejoin')).toBeNull();
    expect(screen.getByText('Join again')).toBeTruthy();
  });
});
