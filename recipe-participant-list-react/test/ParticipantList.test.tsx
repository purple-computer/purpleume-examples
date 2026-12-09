import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const room = vi.hoisted(() => ({
  participants: [] as unknown[],
  state: 'connected',
  handlers: new Map<string, (e: unknown) => void>(),
}));
vi.mock('@purpleume/react', () => ({
  useParticipants: () => room.participants,
  useRoom: () => ({ state: room.state }),
  useRoomEvent: (event: string, handler: (e: unknown) => void) => {
    room.handlers.set(event, handler);
  },
}));

const { ParticipantList } = await import('../src/ParticipantList');

function person(identity: string, name: string, over: Record<string, unknown> = {}) {
  return { identity, name, isLocal: false, connectionQuality: 'good', camera: undefined, microphone: undefined, screen: undefined, ...over };
}

afterEach(() => {
  cleanup();
  room.participants = [];
  room.state = 'connected';
  room.handlers.clear();
});

describe('ParticipantList', () => {
  test('lists everyone with the count, you marked, and the state of each source', () => {
    room.participants = [
      person('user-a', 'Ana', { isLocal: true, microphone: { muted: false }, camera: { muted: false } }),
      person('user-b', 'Bo', { microphone: { muted: true }, connectionQuality: 'poor', screen: { muted: false } }),
    ];
    const { container } = render(<ParticipantList />);
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('Ana (you)')).toBeTruthy();
    const bo = container.querySelector('li[data-identity="user-b"]')!;
    expect(bo.textContent).toContain('Mic muted');
    expect(bo.textContent).toContain('Cam off');
    expect(bo.textContent).toContain('Sharing');
    expect(bo.querySelector('.dot')?.getAttribute('aria-label')).toBe('Poor connection');
  });

  test('the search filters by name', () => {
    room.participants = [person('user-a', 'Ana'), person('user-b', 'Bo')];
    render(<ParticipantList />);
    fireEvent.change(screen.getByLabelText('Search by name'), { target: { value: 'bo' } });
    expect(screen.queryByText('Ana')).toBeNull();
    expect(screen.getByText('Bo')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search by name'), { target: { value: 'zed' } });
    expect(screen.getByText('Nobody matches')).toBeTruthy();
  });

  test('joins and leaves go into the activity log, with the reason', () => {
    const { container } = render(<ParticipantList />);
    act(() => room.handlers.get('participantJoined')!({ participant: { identity: 'user-c', name: 'Cy' } }));
    act(() => room.handlers.get('participantLeft')!({ participant: { identity: 'user-c', name: 'Cy' }, reason: 'kicked' }));
    const log = container.querySelector('.log')!;
    expect(log.textContent).toContain('Cy joined');
    expect(log.textContent).toContain('Cy was removed from the call');
  });

  test('the list is greyed out while reconnecting', () => {
    room.state = 'reconnecting';
    const { container } = render(<ParticipantList />);
    expect(container.querySelector('aside')?.className).toContain('stale');
  });

  test('names are text, not HTML', () => {
    room.participants = [person('user-x', '<img src=x onerror=alert(1)>')];
    const { container } = render(<ParticipantList />);
    expect(container.querySelector('img')).toBeNull();
  });
});
