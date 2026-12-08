import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ParticipantState, TrackState } from '@purpleume/react';

// The hooks read a room; here they return what each test needs.
const hooks = vi.hoisted(() => ({ microphone: {} as Record<string, unknown>, camera: {} as Record<string, unknown> }));
vi.mock('@purpleume/react', () => ({
  useMicrophone: () => hooks.microphone,
  useCamera: () => hooks.camera,
  VideoTrack: () => <video data-testid="video" />,
}));

const { ControlBar } = await import('../src/ControlBar');
const { Tile } = await import('../src/Tile');

afterEach(cleanup);

function capture(over: Record<string, unknown> = {}) {
  return {
    track: {},
    muted: false,
    mutedByServer: false,
    pending: false,
    error: undefined,
    toggle: vi.fn(async () => {}),
    setMuted: vi.fn(async () => {}),
    ...over,
  };
}

function track(over: Partial<TrackState>): TrackState {
  return { sid: 'TR_1', kind: 'video', source: 'camera', isLocal: false, muted: false, mutedByServer: false, ...over } as TrackState;
}

function participant(over: Partial<ParticipantState>): ParticipantState {
  return { sid: 'PA_1', identity: 'user-a', name: 'Ana', metadata: '{"role":"guest"}', isLocal: false, tracks: [], ...over } as ParticipantState;
}

describe('ControlBar', () => {
  test('Mute calls the microphone toggle, Stop video keeps the camera published with setMuted', () => {
    hooks.microphone = capture();
    hooks.camera = capture();
    render(<ControlBar onLeave={() => {}} />);
    fireEvent.click(screen.getByText('Mute'));
    expect(hooks.microphone.toggle).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Stop video'));
    expect(hooks.camera.setMuted).toHaveBeenCalledWith(true);
  });

  test('the labels follow the track, not the click', () => {
    hooks.microphone = capture({ muted: true });
    hooks.camera = capture({ muted: true });
    render(<ControlBar onLeave={() => {}} />);
    expect(screen.getByText('Unmute')).toBeTruthy();
    expect(screen.getByText('Start video')).toBeTruthy();
  });

  test('a mute from the server replaces the button', () => {
    hooks.microphone = capture({ muted: true, mutedByServer: true });
    hooks.camera = capture({ muted: true, mutedByServer: true });
    render(<ControlBar onLeave={() => {}} />);
    expect(screen.getByText('Microphone muted by the host')).toBeTruthy();
    expect(screen.getByText('Camera turned off by the host')).toBeTruthy();
    expect(screen.queryByText('Unmute')).toBeNull();
  });
});

describe('Tile', () => {
  test('a muted microphone shows the badge; a muted camera shows the avatar', () => {
    render(
      <Tile
        participant={participant({
          microphone: track({ kind: 'audio', source: 'microphone', muted: true }),
          camera: track({ muted: true }),
        })}
      />,
    );
    expect(screen.getByText('Muted')).toBeTruthy();
    expect(screen.getByLabelText('Ana, video off').textContent).toBe('A');
    expect(screen.queryByTestId('video')).toBeNull();
  });

  test('an unmuted participant shows video and no badge', () => {
    render(<Tile participant={participant({ microphone: track({ kind: 'audio', source: 'microphone' }), camera: track({}) })} />);
    expect(screen.getByTestId('video')).toBeTruthy();
    expect(screen.queryByText('Muted')).toBeNull();
  });

  test('the host menu mutes, and lifts what the host muted', () => {
    const onHostMute = vi.fn();
    const p = participant({ microphone: track({ kind: 'audio', source: 'microphone' }), camera: track({}) });
    const { rerender } = render(<Tile participant={p} hostMenu onHostMute={onHostMute} />);
    fireEvent.click(screen.getByText('Mute microphone'));
    expect(onHostMute).toHaveBeenCalledWith('user-a', 'microphone', true);

    rerender(<Tile participant={p} hostMenu heldByHost={['microphone']} onHostMute={onHostMute} />);
    fireEvent.click(screen.getByText('Allow microphone'));
    expect(onHostMute).toHaveBeenLastCalledWith('user-a', 'microphone', false);
  });

  test('no host menu on your own tile or for guests', () => {
    render(<Tile participant={participant({ isLocal: true })} hostMenu onHostMute={() => {}} />);
    render(<Tile participant={participant({ identity: 'user-b' })} onHostMute={() => {}} />);
    expect(screen.queryByText('Mute microphone')).toBeNull();
  });
});
