import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const room = vi.hoisted(() => ({
  camera: {} as Record<string, unknown>,
  microphone: {} as Record<string, unknown>,
  devices: {} as Record<string, { deviceId: string; label: string }[]>,
}));
vi.mock('@purpleume/react', () => ({
  useCamera: () => room.camera,
  useMicrophone: () => room.microphone,
  useMediaDevices: (kind: string) => ({ devices: room.devices[kind] ?? [], error: undefined, refresh: () => {} }),
}));

const { DeviceSettings } = await import('../src/DeviceSettings');
const { capturedDeviceId, deviceLabel, loadChoices, pickDevice, saveChoices } = await import('../src/preferences');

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
