// The devices a person chose, kept in localStorage so the next call starts on
// them. Only device ids are stored, and only in this browser.

/** A device as saved: its id, and its label for when the browser gives it a new id. */
export interface Saved {
  id: string;
  label: string;
}

export interface Choices {
  camera?: Saved;
  microphone?: Saved;
  speaker?: Saved;
}

const KEY = 'purpleume-devices';

export function loadChoices(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Choices {
  try {
    const v = JSON.parse(storage?.getItem(KEY) ?? '{}');
    const pick = (x: unknown): Saved | undefined => {
      const d = x as Partial<Saved> | null;
      return typeof d?.id === 'string' && d.id && typeof d.label === 'string' ? { id: d.id, label: d.label } : undefined;
    };
    return { camera: pick(v.camera), microphone: pick(v.microphone), speaker: pick(v.speaker) };
  } catch {
    return {};
  }
}

export function saveChoices(choices: Choices, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage) {
  try {
    storage?.setItem(KEY, JSON.stringify(choices));
  } catch {
    // Private mode or storage full: the choice lasts for this call only.
  }
}

/**
 * The id of the saved device when it is still there, otherwise undefined
 * (the browser's default). Browsers may give a device a new id (cleared site
 * data, a private window), so the label is tried second. Before the first
 * permission, ids and labels are empty and nothing matches.
 */
export function pickDevice(saved: Saved | undefined, devices: readonly Pick<MediaDeviceInfo, 'deviceId' | 'label'>[]): string | undefined {
  if (!saved) return undefined;
  const found = devices.find((d) => d.deviceId && d.deviceId === saved.id) ?? devices.find((d) => d.label && d.label === saved.label);
  return found?.deviceId;
}

/** What to save for a device id picked from `devices`. */
export function toSaved(id: string, devices: readonly Pick<MediaDeviceInfo, 'deviceId' | 'label'>[]): Saved {
  return { id, label: devices.find((d) => d.deviceId === id)?.label ?? '' };
}

/** The device a live track was captured from, to show it as selected. */
export function capturedDeviceId(track: MediaStreamTrack | undefined): string | undefined {
  return track?.getSettings?.().deviceId || undefined;
}

/** Whether this browser can choose the speaker of an audio element (not Safari on iOS, for example). */
export function canChooseSpeaker(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
}

/** A readable name for a device; labels are empty until a camera or microphone was allowed. */
export function deviceLabel(d: Pick<MediaDeviceInfo, 'deviceId' | 'label'>, i: number, kind: string): string {
  return d.label || (d.deviceId === 'default' ? 'Default' : `${kind} ${i + 1}`);
}

/**
 * Start a camera or microphone on a saved device. The SDK asks the browser
 * for exactly that device, so one unplugged after the list was read fails
 * with `device_not_found`: then forget it and start once on the browser's
 * default. Any other failure, or a second one, is thrown.
 */
export async function startOn<T>(
  start: (options?: { deviceId: string }) => Promise<T>,
  deviceId: string | undefined,
  forget: () => void,
): Promise<T> {
  if (!deviceId) return start(undefined);
  try {
    return await start({ deviceId });
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code !== 'device_not_found') throw err;
    forget();
    return start(undefined);
  }
}
