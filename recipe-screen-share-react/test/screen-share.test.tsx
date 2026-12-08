import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ParticipantState, TrackReference, TrackState } from '@purpleume/react';
import { PurpleumeError } from '@purpleume/rtc';

const room = vi.hoisted(() => ({
  screens: [] as TrackReference[],
  participants: [] as ParticipantState[],
  share: {} as Record<string, unknown>,
}));
vi.mock('@purpleume/react', () => ({
  useScreenShare: () => room.share,
  useTracks: () => room.screens,
  useParticipants: () => room.participants,
  VideoTrack: ({ track }: { track: TrackState }) => <video data-testid={`video-${track.sid}`} />,
}));

const { presenterOf, shouldYield } = await import('../src/presenter');
const { ShareButton } = await import('../src/ShareButton');
const { Stage } = await import('../src/Stage');

afterEach(() => {
  cleanup();
  room.screens = [];
  room.participants = [];
});

function person(identity: string, over: Partial<ParticipantState> = {}): ParticipantState {
  return { sid: `PA_${identity}`, identity, name: identity.toUpperCase(), isLocal: false, tracks: [], ...over } as ParticipantState;
}
function screenOf(p: ParticipantState): TrackReference {
  return { participant: p, track: { sid: `TR_${p.identity}`, kind: 'video', source: 'screen', isLocal: p.isLocal } as TrackState };
}
function shareState(over: Record<string, unknown> = {}) {
  return { enabled: false, pending: false, error: undefined, toggle: vi.fn(async () => {}), stop: vi.fn(async () => {}), ...over };
}

describe('presenter', () => {
  test('the first screen in the room is on the stage', () => {
    const a = screenOf(person('user-a'));
    expect(presenterOf([a, screenOf(person('user-b'))])).toBe(a);
    expect(presenterOf([])).toBeUndefined();
  });

  test('when two share at once, the larger identity gives way on every page', () => {
    const me = person('user-b', { isLocal: true });
    expect(shouldYield([screenOf(me), screenOf(person('user-a'))], 'user-b')).toBe(true);
    expect(shouldYield([screenOf(person('user-b', { isLocal: true })), screenOf(person('user-c'))], 'user-b')).toBe(false);
    expect(shouldYield([screenOf(person('user-a'))], 'user-b')).toBe(false); // not sharing
  });
});

describe('ShareButton', () => {
  test('starts and stops sharing in the click', () => {
    room.share = shareState();
    render(<ShareButton identity="user-a" />);
    fireEvent.click(screen.getByText('Share screen'));
    expect(room.share.toggle).toHaveBeenCalled();
  });

  test('shows Stop sharing while your screen is published', () => {
    room.share = shareState({ enabled: true });
    room.screens = [screenOf(person('user-a', { isLocal: true }))];
    render(<ShareButton identity="user-a" />);
    expect(screen.getByText('Stop sharing')).toBeTruthy();
  });

  test('is disabled with the presenter name while someone else shares', () => {
    room.share = shareState();
    room.screens = [screenOf(person('user-b'))];
    render(<ShareButton identity="user-a" />);
    const button = screen.getByText('USER-B is presenting') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  test('closing the picker says the sharing was cancelled', () => {
    // The SDK makes its errors itself; this one has the code closing the picker gives.
    const error = Object.assign(Object.create(PurpleumeError.prototype), { code: 'device_permission_denied', message: 'denied' });
    room.share = shareState({ error });
    render(<ShareButton identity="user-a" />);
    expect(screen.getByRole('alert').textContent).toBe('Sharing was cancelled');
  });

  test('gives way when another share started at the same moment', () => {
    room.share = shareState({ enabled: true });
    room.screens = [screenOf(person('user-b', { isLocal: true })), screenOf(person('user-a'))];
    render(<ShareButton identity="user-b" />);
    expect(room.share.stop).toHaveBeenCalled();
  });
});

describe('Stage', () => {
  test('a grid of cameras while nobody shares', () => {
    room.participants = [person('user-a', { isLocal: true }), person('user-b')];
    const { container } = render(<Stage />);
    expect(container.querySelector('.stage')).toBeNull();
    expect(container.querySelectorAll('.tile')).toHaveLength(2);
  });

  test("someone else's screen goes large with the cameras beside it", () => {
    const b = person('user-b');
    room.participants = [person('user-a', { isLocal: true }), b];
    room.screens = [screenOf(b)];
    const { container } = render(<Stage />);
    expect(container.querySelector('.screen')?.getAttribute('data-presenter')).toBe('user-b');
    expect(screen.getByTestId('video-TR_user-b')).toBeTruthy();
    expect(screen.getByText("USER-B's screen")).toBeTruthy();
    expect(container.querySelectorAll('.strip .tile')).toHaveLength(2);
  });

  test('your own screen is not drawn inside itself', () => {
    const a = person('user-a', { isLocal: true });
    room.participants = [a];
    room.screens = [screenOf(a)];
    render(<Stage />);
    expect(screen.getByText('You are sharing your screen')).toBeTruthy();
    expect(screen.queryByTestId('video-TR_user-a')).toBeNull();
  });
});
