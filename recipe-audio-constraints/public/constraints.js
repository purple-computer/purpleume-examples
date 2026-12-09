// The two capture modes and how to read back what the browser applied. No
// DOM and no SDK here, so the tests can run it in Node.

// Constraints are processing the browser does on the sender's side.
export const MODES = Object.freeze({
  // Talking: remove the echo of the speakers, steady background noise and level swings.
  voice: Object.freeze({ echoCancellation: true, noiseSuppression: true, autoGainControl: true }),
  // Instruments and singing: keep the sound as the microphone hears it.
  music: Object.freeze({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }),
});

const LABELS = { echoCancellation: 'echo cancellation', noiseSuppression: 'noise suppression', autoGainControl: 'auto gain' };

/** The audio constraints for getUserMedia: the mode, on the chosen microphone. */
export function audioConstraints(mode, deviceId) {
  const m = MODES[mode];
  if (!m) throw new Error(`unknown mode: ${mode}`);
  return { ...m, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) };
}

/** One line from MediaStreamTrack.getSettings(): what the browser actually does. */
export function describeSettings(settings) {
  const parts = Object.entries(LABELS)
    .filter(([key]) => typeof settings[key] === 'boolean')
    .map(([key, label]) => `${label} ${settings[key] ? 'on' : 'off'}`);
  if (settings.sampleRate) parts.push(`${settings.sampleRate / 1000} kHz`);
  if (settings.channelCount) parts.push(settings.channelCount === 1 ? 'mono' : `${settings.channelCount} channels`);
  return parts.join(', ') || 'the browser did not report its settings';
}

/** The settings the browser reported differently from what the mode asked for. */
export function notApplied(mode, settings) {
  return Object.keys(LABELS).filter((key) => typeof settings[key] === 'boolean' && settings[key] !== MODES[mode][key]).map((key) => LABELS[key]);
}

/** Labels for the microphone picker. Labels are empty until the user allowed the microphone. */
export function microphones(devices) {
  return devices
    .filter((d) => d.kind === 'audioinput')
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
}
