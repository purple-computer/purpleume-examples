// The verdicts of the pre-call check: camera, microphone and network.
//
// No SDK import: index.html passes the errors of getUserMedia, the samples
// of an AnalyserNode and the results of `measureRtt`, and the tests pass plain
// values. Each verdict is { status: 'pass' | 'warn' | 'fail', text, fix? }.

/** A camera or microphone that could not be opened, from the DOMException of getUserMedia. */
export function deviceProblem(err, what = 'camera') {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return { status: 'fail', text: `The browser does not let this page use the ${what}.`, fix: `Click the camera icon in the address bar, allow the ${what}, and check again.` };
    case 'NotFoundError':
    case 'OverconstrainedError':
      return { status: 'fail', text: `No ${what} was found.`, fix: `Connect a ${what}, or pick another one in the menu.` };
    case 'NotReadableError':
    case 'AbortError':
      return { status: 'fail', text: `The ${what} is busy.`, fix: `Close other apps or tabs that use the ${what}, then check again.` };
    default:
      return { status: 'fail', text: `The ${what} could not be opened (${err?.name ?? 'unknown'}).`, fix: 'Reload the page and check again.' };
  }
}

/** The camera verdict from the preview's size; 0 means no picture has arrived. */
export function cameraVerdict(width, height) {
  if (!width || !height) return { status: 'warn', text: 'The camera is open but shows no picture yet.', fix: 'Check that nothing covers the lens, or pick another camera.' };
  return { status: 'pass', text: `The camera works (${width}x${height}).` };
}

/** Loudness (0 to 1, root mean square) of one frame of AnalyserNode.getByteTimeDomainData. */
export function rmsLevel(samples) {
  if (!samples?.length) return 0;
  let sum = 0;
  for (const s of samples) {
    const v = (s - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

/** Below this loudness the microphone counts as silent. */
export const SILENCE = 0.01;

/** The microphone verdict from the loudest frame heard while the person was asked to speak. */
export function micVerdict(peak) {
  if (peak >= SILENCE) return { status: 'pass', text: 'The microphone hears you.' };
  return { status: 'warn', text: 'The microphone is open but heard nothing.', fix: 'Say something, check the mute switch on your headset, or pick another microphone.' };
}

/**
 * The network verdict from the measurements of the connection points (the
 * results of measureRtt; failed ones are null). The closest one counts: the
 * SDK connects through the edge with the lowest round trip.
 */
export function networkVerdict(results) {
  const ok = (results ?? []).filter((r) => r && typeof r.rttMs === 'number');
  if (ok.length === 0) {
    return { status: 'fail', text: 'No connection point of the call answered.', fix: 'Check your connection. A company network or VPN may block it; try another network.' };
  }
  const best = ok.reduce((a, b) => (b.rttMs < a.rttMs ? b : a));
  const ms = Math.round(best.rttMs);
  const where = best.name ? ` to ${best.name}` : '';
  if (best.jitterMs > 30 && best.jitterMs > best.minMs / 2) {
    return { status: 'warn', text: `Unsteady connection: ${ms} ms${where}, spread ${Math.round(best.jitterMs)} ms.`, fix: 'Move closer to the Wi-Fi router, or use a cable.', best };
  }
  if (ms > 250) return { status: 'warn', text: `Far from the nearest connection point: ${ms} ms${where}.`, fix: 'The call works, with a noticeable delay.', best };
  return { status: 'pass', text: `The network is fine: ${ms} ms${where}.`, best };
}

/** The line next to Join, from the three verdicts. Join stays possible: a warning is not a wall. */
export function summary(rows) {
  const list = Object.values(rows).filter(Boolean);
  if (list.some((r) => r.status === 'fail')) return { status: 'fail', text: 'Something needs fixing before the call works well. You can still join.' };
  if (list.some((r) => r.status === 'warn')) return { status: 'warn', text: 'Ready, with a warning.' };
  return { status: 'pass', text: 'Everything works. Ready to join.' };
}
