// The pre-join check, without the room: ask for the camera and the microphone,
// fall back to what exists, and put each failure into words a user can act on.
// Plain functions over navigator.mediaDevices and navigator.permissions, so the
// tests can run them in Node with stand-ins.

/** What went wrong, from a getUserMedia DOMException or a PurpleumeError. */
export function kindOf(err) {
  // A PurpleumeError from publishCamera / publishMicrophone carries a code.
  switch (err?.code) {
    case 'device_permission_denied': return 'denied';
    case 'device_not_found': return 'not_found';
    case 'device_in_use': return 'in_use';
  }
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError': // old Chrome
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError': // old Chrome
      return 'not_found';
    case 'NotReadableError':
    case 'TrackStartError': // old Chrome
    case 'AbortError': // Firefox, when the device could not start
      return 'in_use';
    case 'OverconstrainedError':
      return 'constraints';
    case 'TypeError': // no mediaDevices: an http:// page
      return 'insecure';
  }
  return 'unknown';
}

/** A sentence for each kind of failure. `what` is "camera", "microphone" or "camera and microphone". */
export function explain(kind, what = 'camera and microphone') {
  switch (kind) {
    case 'denied':
      return `The browser is not allowing the ${what}. Click the camera icon or the padlock in the address bar, allow access for this site, and check again.`;
    case 'not_found':
      return `No ${what} was found. Connect one and check again, or join without it.`;
    case 'in_use':
      return `The ${what} is in use by another app (a video call, OBS, the Camera app). Close it and check again.`;
    case 'constraints':
      return `The selected ${what} cannot deliver what was asked for. Pick another device or check again.`;
    case 'insecure':
      return 'This page must be opened over https:// (or on localhost) to use the camera and the microphone.';
    default:
      return `The ${what} could not be started. Check again, or reload the page.`;
  }
}

/**
 * The state of each permission before asking, where the browser can say:
 * 'granted', 'denied', 'prompt', or 'unknown' (Firefox and Safari do not
 * always know the names "camera" and "microphone").
 */
export async function permissionStates(permissions) {
  const one = async (name) => {
    try {
      return (await permissions.query({ name })).state;
    } catch {
      return 'unknown';
    }
  };
  if (!permissions?.query) return { camera: 'unknown', microphone: 'unknown' };
  const [camera, microphone] = await Promise.all([one('camera'), one('microphone')]);
  return { camera, microphone };
}

function constraint(deviceId) {
  return deviceId ? { deviceId: { exact: deviceId } } : true;
}

/**
 * Ask for both devices, then for each one alone when both together fail with
 * "not found" (a laptop without a camera, a desktop without a microphone).
 * Resolves with the stream that worked and what it holds; never rejects.
 *
 *   { stream, camera: true|false, microphone: true|false, errors: { camera?, microphone? } }
 *
 * An error is a kind from kindOf. Stop the stream's tracks before joining, so
 * the devices are free for the SDK.
 */
export async function checkDevices(mediaDevices, { cameraId, microphoneId } = {}) {
  if (!mediaDevices?.getUserMedia) {
    return { stream: null, camera: false, microphone: false, errors: { camera: 'insecure', microphone: 'insecure' } };
  }
  const ask = (c) => mediaDevices.getUserMedia(c).then((stream) => ({ stream }), (error) => ({ error }));
  const has = (stream, kind) => stream.getTracks().some((t) => t.kind === kind);

  const both = await ask({ video: constraint(cameraId), audio: constraint(microphoneId) });
  if (both.stream) return { stream: both.stream, camera: has(both.stream, 'video'), microphone: has(both.stream, 'audio'), errors: {} };

  const kind = kindOf(both.error);
  // Denied, in use and the rest apply to the pair: asking again one by one
  // would show the prompt twice or fail the same way.
  if (kind !== 'not_found' && kind !== 'constraints') {
    return { stream: null, camera: false, microphone: false, errors: { camera: kind, microphone: kind } };
  }
  const mic = await ask({ audio: constraint(microphoneId) });
  const cam = await ask({ video: constraint(cameraId) });
  const tracks = [...(mic.stream?.getTracks() ?? []), ...(cam.stream?.getTracks() ?? [])];
  const errors = {};
  if (mic.error) errors.microphone = kindOf(mic.error);
  if (cam.error) errors.camera = kindOf(cam.error);
  return {
    stream: tracks.length ? new globalThis.MediaStream(tracks) : null,
    camera: !cam.error,
    microphone: !mic.error,
    errors,
  };
}

/** The devices of one kind ('videoinput' or 'audioinput'), as options for a menu. */
export function optionsOf(devices, kind) {
  return devices
    .filter((d) => d.kind === kind && d.deviceId)
    .map((d, i) => ({ value: d.deviceId, label: d.label || `${kind === 'videoinput' ? 'Camera' : 'Microphone'} ${i + 1}` }));
}

/** What to say about joining with what passed the check. */
export function joinPlan({ camera, microphone }) {
  if (camera && microphone) return 'Join with camera and microphone';
  if (microphone) return 'Join with microphone only';
  if (camera) return 'Join with camera only';
  return 'Join as a listener';
}
