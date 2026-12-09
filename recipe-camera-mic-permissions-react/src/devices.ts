// The device check of the pre-join screen, and the words for each outcome.
// Nothing here talks to purpleUMe: it asks the browser, so that the room is
// joined only with what the person can send.

/** What happened to one device. */
export type DeviceStatus = 'ok' | 'denied' | 'missing' | 'busy' | 'failed';
export type Device = 'camera' | 'microphone';

export interface CheckResult {
  camera: DeviceStatus;
  microphone: DeviceStatus;
  /** The test capture, for the preview and the level meter. Stop it before joining. */
  stream: MediaStream | null;
}

/** What `navigator.permissions` says, where the browser answers for cameras and microphones. */
export type PermissionAnswer = 'granted' | 'denied' | 'prompt' | 'unknown';

type MediaDevicesLike = Pick<MediaDevices, 'getUserMedia'>;
type PermissionsLike = { query(d: { name: string }): Promise<{ state: string }> };

/**
 * One status for an error of getUserMedia (a DOMException name) or of the SDK
 * (a `PurpleumeError` code, from `camera.start()` in the call).
 */
export function classify(err: unknown): DeviceStatus {
  const e = err as { code?: unknown; name?: unknown } | null;
  const key = typeof e?.code === 'string' ? e.code : typeof e?.name === 'string' ? e.name : '';
  switch (key) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'device_permission_denied':
      return 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
    case 'device_not_found':
      return 'missing';
    case 'NotReadableError':
    case 'AbortError':
    case 'device_in_use':
      return 'busy';
    default:
      return 'failed';
  }
}

/** Chrome and Edge answer for `camera` and `microphone`; Firefox and Safari may not, which is `unknown`. */
export async function readPermission(
  name: Device,
  permissions: PermissionsLike | undefined = globalThis.navigator?.permissions as PermissionsLike | undefined,
): Promise<PermissionAnswer> {
  try {
    const { state } = await permissions!.query({ name });
    return state === 'granted' || state === 'denied' || state === 'prompt' ? state : 'unknown';
  } catch {
    return 'unknown';
  }
}

async function single(md: MediaDevicesLike, device: Device) {
  try {
    const stream = await md.getUserMedia(device === 'camera' ? { video: true } : { audio: true });
    return { status: 'ok' as const, tracks: stream.getTracks() };
  } catch (err) {
    return { status: classify(err), tracks: [] as MediaStreamTrack[] };
  }
}

/**
 * Ask for both devices with one prompt. Only when that fails, find out which
 * device is the problem, without asking again for one the person blocked.
 */
export async function checkDevices(
  md: MediaDevicesLike,
  permission: (d: Device) => Promise<PermissionAnswer> = readPermission,
  makeStream: (tracks: MediaStreamTrack[]) => MediaStream = (t) => new MediaStream(t),
): Promise<CheckResult> {
  try {
    const stream = await md.getUserMedia({ audio: true, video: true });
    return { camera: 'ok', microphone: 'ok', stream };
  } catch (err) {
    if (classify(err) === 'denied') {
      // Blocked. A second request would fail at once, or prompt again after a
      // dismissal, so ask again only for a device the browser says is allowed
      // (one of the two blocked in the site settings, the other one not).
      const [cam, mic] = await Promise.all([permission('camera'), permission('microphone')]);
      if (cam === 'denied' && mic === 'granted') {
        const m = await single(md, 'microphone');
        return { camera: 'denied', microphone: m.status, stream: m.tracks.length ? makeStream(m.tracks) : null };
      }
      if (mic === 'denied' && cam === 'granted') {
        const c = await single(md, 'camera');
        return { camera: c.status, microphone: 'denied', stream: c.tracks.length ? makeStream(c.tracks) : null };
      }
      return { camera: 'denied', microphone: 'denied', stream: null };
    }
    // Missing or busy: one device at a time, the microphone first.
    const m = await single(md, 'microphone');
    const c = await single(md, 'camera');
    const tracks = [...m.tracks, ...c.tracks];
    return { camera: c.status, microphone: m.status, stream: tracks.length ? makeStream(tracks) : null };
  }
}

/** Release the camera light and the microphone indicator. */
export function stopStream(stream: MediaStream | null | undefined) {
  for (const t of stream?.getTracks() ?? []) t.stop();
}

/** What to tell the person, or null when the device works. */
export function advice(device: Device, status: DeviceStatus | undefined, detail?: string): string | null {
  const thing = device === 'camera' ? 'camera' : 'microphone';
  switch (status) {
    case 'denied':
      return `Access to the ${thing} is blocked. Click the camera or lock icon at the left of the address bar, allow the ${thing} for this site, then press Check again.`;
    case 'missing':
      return `No ${thing} was found. Plug one in: this page checks again when a device is connected.`;
    case 'busy':
      return `The ${thing} is in use by another app or tab, or the system refused it. Close the other video app, then press Check again.`;
    case 'failed':
      return `The browser could not start the ${thing}${detail ? `: ${detail}` : ''}.`;
    default:
      return null;
  }
}

/** The join button for what works. */
export function joinLabel(r: Pick<CheckResult, 'camera' | 'microphone'>): string {
  if (r.camera === 'ok' && r.microphone === 'ok') return 'Join';
  if (r.microphone === 'ok') return 'Join with microphone only';
  if (r.camera === 'ok') return 'Join with camera only';
  return 'Join to watch and listen';
}
