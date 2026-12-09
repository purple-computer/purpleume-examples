import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

// The hooks read a room; here they return what each test sets. useRoomEvent
// subscribes to a small emitter, so a test can fire SDK events.
const room = vi.hoisted(() => ({
  state: 'connected',
  camera: {} as Record<string, unknown>,
  microphone: {} as Record<string, unknown>,
  listeners: new Map<string, Set<(e: unknown) => void>>(),
}));
function fire(name: string, event: unknown) {
  act(() => {
    for (const fn of room.listeners.get(name) ?? []) fn(event);
  });
}
vi.mock('@purpleume/react', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    useRoom: () => ({ state: room.state, disconnect: vi.fn() }),
    useParticipants: () => [],
    usePlaybackBlocked: () => ({ blocked: false }),
    useCamera: () => room.camera,
    useMicrophone: () => room.microphone,
    VideoTrack: () => null,
    useRoomEvent: (name: string, fn: (e: unknown) => void) => {
      const latest = useRef(fn);
      latest.current = fn;
      useEffect(() => {
        const h = (e: unknown) => latest.current(e);
        if (!room.listeners.has(name)) room.listeners.set(name, new Set());
        room.listeners.get(name)!.add(h);
        return () => void room.listeners.get(name)!.delete(h);
      }, [name]);
    },
  };
});

const { Call } = await import('../src/Call');
const { PreJoin } = await import('../src/PreJoin');

const session = { room: 'standup', name: 'Ana', identity: 'user-a', seat: 's', firstToken: 't', camera: true, microphone: true };
const capture = (start: () => Promise<unknown>) => ({ start: vi.fn(start), track: undefined, pending: false });

afterEach(cleanup);

describe('Call', () => {
  beforeEach(() => {
    room.listeners.clear();
    room.state = 'connected';
  });

  test('publishes what the check found, and explains a busy camera', async () => {
    room.camera = capture(() => Promise.reject(Object.assign(new Error('in use'), { code: 'device_in_use' })));
    room.microphone = capture(async () => ({}));
    render(<Call session={session} />);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringMatching(/in use by another app/));
    expect(room.microphone.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Try the camera again' })).toBeTruthy();
  });

  test('a microphone-only session never starts the camera', () => {
    room.camera = capture(async () => ({}));
    room.microphone = capture(async () => ({}));
    render(<Call session={{ ...session, camera: false }} />);
    expect(room.camera.start).not.toHaveBeenCalled();
    expect(room.microphone.start).toHaveBeenCalledTimes(1);
  });

  test('devicesChanged tries again what is missing; trackEnded is shown', async () => {
    room.camera = capture(() => Promise.reject(Object.assign(new Error('none'), { code: 'device_not_found' })));
    room.microphone = capture(async () => ({}));
    render(<Call session={session} />);
    await screen.findByText(/No camera was found/);
    fire('devicesChanged', {});
    expect(room.camera.start).toHaveBeenCalledTimes(2);
    fire('trackEnded', { publication: { source: 'microphone' }, reason: 'device_lost' });
    expect(screen.getByText('The microphone went away.')).toBeTruthy();
  });
});

describe('PreJoin', () => {
  let getUserMedia: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    getUserMedia = vi.fn();
    const stop = vi.fn();
    vi.stubGlobal('MediaStream', class {
      constructor(private tracks: unknown[] = []) {}
      getTracks() { return this.tracks; }
      getAudioTracks() { return []; }
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    getUserMedia.mockImplementation(async (c: MediaStreamConstraints) => {
      if (c.video) throw Object.assign(new Error('no camera'), { name: 'NotFoundError' });
      return { getTracks: () => [{ kind: 'audio', stop }], getAudioTracks: () => [] };
    });
  });

  test('nothing is asked before the click; then a microphone-only join', async () => {
    const onJoin = vi.fn();
    render(<PreJoin onJoin={onJoin} busy={false} />);
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Check devices' }));
    const join = await screen.findByRole('button', { name: 'Join with microphone only' });
    expect(screen.getByText(/No camera was found/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ana' } });
    fireEvent.click(join);
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith('permissions-demo', 'Ana', { camera: false, microphone: true }));
  });
});
