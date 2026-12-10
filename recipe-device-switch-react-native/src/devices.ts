// The camera facing and the audio outputs, kept apart from the views so they
// can be tested without a phone.

export type Facing = 'user' | 'environment';

/** The other lens. */
export const otherFacing = (f: Facing): Facing => (f === 'user' ? 'environment' : 'user');

/** The label of the flip button: where a tap moves the camera. */
export const flipLabel = (f: Facing) => (f === 'user' ? 'Back camera' : 'Front camera');

/** The outputs react-native-incall-manager names on Android, in the order the list shows them. */
export const OUTPUTS = ['EARPIECE', 'SPEAKER_PHONE', 'WIRED_HEADSET', 'BLUETOOTH'] as const;
export type Output = (typeof OUTPUTS)[number];

export const outputLabel: Record<Output, string> = {
  EARPIECE: 'Earpiece',
  SPEAKER_PHONE: 'Speaker',
  WIRED_HEADSET: 'Headset',
  BLUETOOTH: 'Bluetooth',
};

export interface AudioRoutes {
  /** In the order of OUTPUTS, without duplicates. */
  available: Output[];
  current: Output | undefined;
}

const isOutput = (v: unknown): v is Output => typeof v === 'string' && (OUTPUTS as readonly string[]).includes(v);

/**
 * From InCallManager's `onAudioDeviceChanged` event (Android), or the answer
 * of `chooseAudioRoute`: `{ availableAudioDeviceList: '["EARPIECE","SPEAKER_PHONE"]',
 * selectedAudioDevice: 'SPEAKER_PHONE' }`. The list arrives as a JSON string.
 * Names this app does not know are left out.
 */
export function parseRoutes(data: unknown): AudioRoutes {
  if (!data || typeof data !== 'object') return { available: [], current: undefined };
  const { availableAudioDeviceList: list, selectedAudioDevice: selected } = data as Record<string, unknown>;
  let names: unknown = list;
  if (typeof list === 'string') {
    try {
      names = JSON.parse(list);
    } catch {
      names = [];
    }
  }
  const found = new Set(Array.isArray(names) ? names.filter(isOutput) : []);
  const current = isOutput(selected) ? selected : undefined;
  if (current) found.add(current);
  return { available: OUTPUTS.filter((o) => found.has(o)), current };
}

/** A list only when two or more outputs are connected. */
export const canChoose = (r: AudioRoutes) => r.available.length > 1;
