import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const room = vi.hoisted(() => ({
  camera: {} as Record<string, unknown>,
  microphone: {} as Record<string, unknown>,
  devices: {} as Record<string, { deviceId: string; label: string }[]>,
  // The handlers given to useRoomEvent in the last render, by event name.
  handlers: {} as Record<string, (event: unknown) => void>,
}));
vi.mock('@purpleume/react', () => ({
  useCamera: () => room.camera,
  useMicrophone: () => room.microphone,
  useMediaDevices: (kind: string) => ({ devices: room.devices[kind] ?? [], error: undefined, refresh: () => {} }),
  useRoom: () => ({ state: 'connected', disconnect: async () => {} }),
  useParticipants: () => [],
  useRoomEvent: (name: string, handler: (event: unknown) => void) => void (room.handlers[name] = handler),
  usePlaybackBlocked: () => ({ blocked: false, resume: () => {} }),
  VideoTrack: () => null,
}));

const { DeviceSettings } = await import('../src/DeviceSettings');
const { Call } = await import('../src/Call');
const { capturedDeviceId, deviceLabel, loadChoices, pickDevice, saveChoices, startOn } = await import('../src/preferences');

const gone = () => Object.assign(new Error('no camera matches the request'), { code: 'device_not_found' });

const live = (deviceId: string) => ({ track: { mediaStreamTrack: { getSettings: () => ({ deviceId }) } } });

beforeEach(() => {
  localStorage.clear();
  room.devices = {
    videoinput: [{ deviceId: 'cam-1', label: 'Front' }, { deviceId: 'cam-2', label: 'USB camera' }],
    audioinput: [{ deviceId: 'mic-1', label: 'Built-in' }, { deviceId: 'mic-2', label: 'Headset' }],
    audiooutput: [{ deviceId: 'default', label: '' }, { deviceId: 'spk-2', label: 'Headset' }],
  };
  room.camera = { track: live('cam-1'), pending: false, start: vi.fn(async () => ({})) };
  room.microphone = { track: live('mic-1'), pending: false, muted: false, start: vi.fn(async () => ({})), setMuted: vi.fn(async () => {}) };
});
afterEach(cleanup);

describe('preferences', () => {
  test('saved and loaded; junk is ignored', () => {
    saveChoices({ camera: { id: 'cam-2', label: 'USB camera' }, speaker: { id: 'spk-2', label: 'Headset' } });
    expect(loadChoices()).toEqual({ camera: { id: 'cam-2', label: 'USB camera' }, microphone: undefined, speaker: { id: 'spk-2', label: 'Headset' } });
    localStorage.setItem('purpleume-devices', '{"camera":"old-format"}');
    expect(loadChoices().camera).toBeUndefined();
    localStorage.setItem('purpleume-devices', '{not json');
    expect(loadChoices()).toEqual({});
  });

  test('the saved device by id, then by label; gone means the default', () => {
    const list = [{ deviceId: 'cam-1', label: 'Front' }, { deviceId: 'cam-3', label: 'USB camera' }];
    expect(pickDevice({ id: 'cam-1', label: 'Front' }, list)).toBe('cam-1');
    // The browser gave the USB camera a new id.
    expect(pickDevice({ id: 'cam-2', label: 'USB camera' }, list)).toBe('cam-3');
    expect(pickDevice({ id: 'cam-9', label: 'Gone' }, list)).toBeUndefined();
    expect(pickDevice(undefined, list)).toBeUndefined();
    // Before the first permission: empty ids and labels match nothing.
    expect(pickDevice({ id: 'cam-1', label: '' }, [{ deviceId: '', label: '' }])).toBeUndefined();
  });

  test('labels and the captured device', () => {
    expect(deviceLabel({ deviceId: 'x', label: '' }, 1, 'Camera')).toBe('Camera 2');
    expect(deviceLabel({ deviceId: 'default', label: '' }, 0, 'Speaker')).toBe('Default');
    expect(capturedDeviceId({ getSettings: () => ({ deviceId: 'cam-1' }) } as unknown as MediaStreamTrack)).toBe('cam-1');
    expect(capturedDeviceId(undefined)).toBeUndefined();
  });

  test('a saved device that is gone is forgotten, and the default is started once', async () => {
    const start = vi.fn(async (o?: { deviceId: string }) => (o ? Promise.reject(gone()) : 'default'));
    const forget = vi.fn();
    await expect(startOn(start, 'cam-9', forget)).resolves.toBe('default');
    expect(start.mock.calls).toEqual([[{ deviceId: 'cam-9' }], [undefined]]);
    expect(forget).toHaveBeenCalledOnce();
  });

  test('no saved device, another failure, or a second failure: no retry, no forgetting', async () => {
    const forget = vi.fn();
    const ok = vi.fn(async () => 'default');
    await startOn(ok, undefined, forget);
    expect(ok.mock.calls).toEqual([[undefined]]);
    const busy = vi.fn(async () => Promise.reject(Object.assign(new Error('in use'), { code: 'device_in_use' })));
    await expect(startOn(busy, 'cam-1', forget)).rejects.toMatchObject({ code: 'device_in_use' });
    expect(busy).toHaveBeenCalledOnce();
    expect(forget).not.toHaveBeenCalled();
    // No camera at all: the retry fails too, and that error is the one thrown.
    const none = vi.fn(async () => Promise.reject(gone()));
    await expect(startOn(none, 'cam-9', forget)).rejects.toMatchObject({ code: 'device_not_found' });
    expect(none).toHaveBeenCalledTimes(2);
  });
});

describe('Call', () => {
  const session = { room: 'r', name: 'n' } as Parameters<typeof Call>[0]['session'];
  const list = (devices: { kind: string; deviceId: string; label: string }[]) =>
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: async () => devices } });

  test('a saved camera unplugged after the list was read: the default camera, and the choice is forgotten', async () => {
    saveChoices({ camera: { id: 'cam-2', label: 'USB camera' }, microphone: { id: 'mic-2', label: 'Headset' } });
    list([
      { kind: 'videoinput', deviceId: 'cam-2', label: 'USB camera' },
      { kind: 'audioinput', deviceId: 'mic-2', label: 'Headset' },
    ]);
    room.camera.start = vi.fn(async (o?: { deviceId: string }) => (o ? Promise.reject(gone()) : {}));
    render(<Call session={session} speaker={undefined} onSpeaker={() => {}} />);
    await waitFor(() => expect(room.camera.start).toHaveBeenLastCalledWith(undefined));
    expect(room.camera.start).toHaveBeenCalledWith({ deviceId: 'cam-2' });
    expect(room.microphone.start).toHaveBeenCalledWith({ deviceId: 'mic-2' });
    expect(loadChoices()).toMatchObject({ camera: undefined, microphone: { id: 'mic-2' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a camera that cannot start at all is shown, not swallowed', async () => {
    list([]);
    room.camera.start = vi.fn(async () => Promise.reject(gone()));
    render(<Call session={session} speaker={undefined} onSpeaker={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Camera: no camera matches the request');
  });
});

describe('DeviceSettings', () => {
  test('shows the device each track was captured from', () => {
    render(<DeviceSettings speaker={undefined} onSpeaker={() => {}} />);
    expect((screen.getByLabelText('Camera') as HTMLSelectElement).value).toBe('cam-1');
    expect((screen.getByLabelText('Microphone') as HTMLSelectElement).value).toBe('mic-1');
  });

  test('picking a camera publishes it in place of the old one and remembers it', async () => {
    render(<DeviceSettings speaker={undefined} onSpeaker={() => {}} />);
    fireEvent.change(screen.getByLabelText('Camera'), { target: { value: 'cam-2' } });
    await waitFor(() => expect(room.camera.start).toHaveBeenCalledWith({ deviceId: 'cam-2' }));
    await waitFor(() => expect(loadChoices().camera).toEqual({ id: 'cam-2', label: 'USB camera' }));
  });

  test('a muted microphone stays muted on the new device', async () => {
    room.microphone.muted = true;
    render(<DeviceSettings speaker={undefined} onSpeaker={() => {}} />);
    fireEvent.change(screen.getByLabelText('Microphone'), { target: { value: 'mic-2' } });
    await waitFor(() => expect(room.microphone.setMuted).toHaveBeenCalledWith(true));
    expect(room.microphone.start).toHaveBeenCalledWith({ deviceId: 'mic-2' });
  });

  test('a failed switch is shown and not remembered', async () => {
    room.camera.start = vi.fn(async () => Promise.reject(new Error('the camera could not be started (it may be in use)')));
    render(<DeviceSettings speaker={undefined} onSpeaker={() => {}} />);
    fireEvent.change(screen.getByLabelText('Camera'), { target: { value: 'cam-2' } });
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringMatching(/in use/));
    expect(loadChoices().camera).toBeUndefined();
  });

  // What the hooks and the event say when a device is unplugged during the call.
  const unplug = (source: 'camera' | 'microphone', { muted = false, reason = 'device_lost' } = {}) => {
    room[source].track = undefined;
    room[source].muted = false;
    act(() => room.handlers.trackEnded!({ publication: { source, muted }, reason }));
  };

  test('an unplugged camera is shown, no other one is started, and picking one clears the notice', async () => {
    render(<DeviceSettings speaker={undefined} onSpeaker={() => {}} />);
    unplug('camera');
    expect(screen.getByRole('alert').textContent).toBe('Your camera was disconnected. Pick a camera to turn it back on.');
    expect((screen.getByLabelText('Camera') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('Camera off');
    expect(room.camera.start).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Camera'), { target: { value: 'cam-2' } });
    await waitFor(() => expect(loadChoices().camera).toEqual({ id: 'cam-2', label: 'USB camera' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a camera and a microphone lost together are both shown', () => {
    render(<DeviceSettings speaker={undefined} onSpeaker={() => {}} />);
    unplug('camera', { reason: 'restart_failed' });
    unplug('microphone');
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([
      'Your camera could not be started again. Pick a camera to turn it back on.',
      'Your microphone was disconnected. Pick a microphone to turn it back on.',
    ]);
  });

  test('a microphone unplugged while muted comes back muted, also after a failed try', async () => {
    room.microphone.start = vi.fn(async () => ({})).mockRejectedValueOnce(new Error('in use'));
    render(<DeviceSettings speaker={undefined} onSpeaker={() => {}} />);
    unplug('microphone', { muted: true });
    fireEvent.change(screen.getByLabelText('Microphone'), { target: { value: 'mic-2' } });
    expect((await screen.findByRole('alert')).textContent).toBe('Microphone: in use');
    expect(room.microphone.setMuted).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Microphone'), { target: { value: 'mic-1' } });
    await waitFor(() => expect(room.microphone.setMuted).toHaveBeenCalledWith(true));
  });

  test('a microphone unplugged while on comes back on', async () => {
    render(<DeviceSettings speaker={undefined} onSpeaker={() => {}} />);
    unplug('microphone');
    fireEvent.change(screen.getByLabelText('Microphone'), { target: { value: 'mic-2' } });
    await waitFor(() => expect(loadChoices().microphone).toEqual({ id: 'mic-2', label: 'Headset' }));
    expect(room.microphone.setMuted).not.toHaveBeenCalled();
  });

  test('the speaker goes to the parent, where browsers can choose one', () => {
    // jsdom has no setSinkId: give it one, as Chrome and Firefox do.
    Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', { configurable: true, value: async () => {} });
    const onSpeaker = vi.fn();
    render(<DeviceSettings speaker={undefined} onSpeaker={onSpeaker} />);
    fireEvent.change(screen.getByLabelText('Speaker'), { target: { value: 'spk-2' } });
    expect(onSpeaker).toHaveBeenCalledWith('spk-2');
    expect(loadChoices().speaker).toEqual({ id: 'spk-2', label: 'Headset' });
    delete (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId;
  });

  test('switching disables the menus', () => {
    room.camera.pending = true;
    render(<DeviceSettings speaker={undefined} onSpeaker={() => {}} />);
    expect((screen.getByLabelText('Camera') as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText('Switching...')).toBeTruthy();
  });
});
