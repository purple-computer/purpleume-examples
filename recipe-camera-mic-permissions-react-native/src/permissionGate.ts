// The camera and microphone permissions, turned into one state for the
// screen. The statuses are those of react-native-permissions:
//
// - `denied`: not allowed, and the system will still ask. Before the first
//   question both systems read `denied`.
// - `blocked`: refused for good. Android after "Don't allow" twice; iOS after
//   the first refusal. Only the system settings can change it.
// - `granted` (or `limited`): allowed.
// - `unavailable`: the device has no such hardware, or (iOS) a restriction
//   such as Screen Time turns it off.

export type Status = 'unavailable' | 'denied' | 'limited' | 'granted' | 'blocked';

export type Gate =
  /** Not asked yet in this run of the app: explain, then ask. */
  | 'ask'
  /** Both allowed: join with the camera and the microphone. */
  | 'ready'
  /** The microphone is allowed and the camera is not (or there is none): join with the microphone only. */
  | 'microphoneOnly'
  /** The microphone was refused, but the system will ask again. */
  | 'askAgain'
  /** The microphone was refused for good: only the system settings help. */
  | 'openSettings';

export interface GateState {
  gate: Gate;
  /** The camera was refused for good: the settings are the way to turn it on. */
  cameraBlocked: boolean;
  /** The device has no camera, or a restriction turns it off. */
  noCamera: boolean;
}

const allowed = (s: Status) => s === 'granted' || s === 'limited';

// purpleume:excerpt start
/**
 * One state for the screen from the two statuses. `asked`: the app has asked
 * in this run; before that, `denied` means "not asked yet".
 */
export function decide(camera: Status, microphone: Status, asked: boolean): GateState {
  const extra = { cameraBlocked: camera === 'blocked', noCamera: camera === 'unavailable' };
  if (allowed(camera) && allowed(microphone)) return { gate: 'ready', ...extra };
  // The call needs the microphone.
  if (microphone === 'blocked' || microphone === 'unavailable') return { gate: 'openSettings', ...extra };
  if (allowed(microphone)) return { gate: 'microphoneOnly', ...extra };
  return { gate: asked ? 'askAgain' : 'ask', ...extra };
}
// purpleume:excerpt end

/** What the token may allow for this state, and so what the call publishes. */
export function sourcesFor(state: GateState): ('camera' | 'microphone')[] {
  if (state.gate === 'ready') return ['camera', 'microphone'];
  if (state.gate === 'microphoneOnly') return ['microphone'];
  return [];
}

/** The line the screen shows for each state. */
export function explain(state: GateState): string {
  switch (state.gate) {
    case 'ask':
      return 'The call uses your camera and microphone. The system will ask you next.';
    case 'ready':
      return 'Camera and microphone are allowed.';
    case 'microphoneOnly':
      if (state.noCamera) return 'The camera is not available on this device. You can join with the microphone.';
      return state.cameraBlocked
        ? 'The camera is turned off for this app. Join without it, or turn it on in the settings.'
        : 'The camera is not allowed. Join without it, or allow it.';
    case 'askAgain':
      return 'The call needs the microphone. Allow it to join.';
    case 'openSettings':
      return 'The microphone is turned off for this app. Turn it on in the settings, then come back.';
  }
}

/** Words for the SDK's device errors when publishing. */
export function deviceError(code: string, source: 'camera' | 'microphone'): string | undefined {
  switch (code) {
    case 'device_not_found':
      return `No ${source} found on this device.`;
    case 'device_in_use':
      return `Another app is using the ${source}.`;
    case 'device_permission_denied':
      return `The ${source} is not allowed. Allow it in the settings.`;
    default:
      return undefined;
  }
}
