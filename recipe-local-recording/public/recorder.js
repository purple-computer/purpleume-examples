// The parts of the recorder that need no browser, so the tests can run them in Node.

/** The topic of the "recording started / stopped" notice. */
export const TOPIC = 'recording';

// In order of preference. Chrome and Firefox record WebM; Safari records MP4.
export const MIME_TYPES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
];

/** The first type the browser can record, or '' to let it choose. */
export function pickMimeType(isTypeSupported) {
  return MIME_TYPES.find((t) => isTypeSupported(t)) ?? '';
}

/** A file name for the recording, from the time it started and the type. */
export function fileName(startedAt, mimeType) {
  const stamp = startedAt.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `call-${stamp}.${mimeType.startsWith('video/mp4') ? 'mp4' : 'webm'}`;
}

/**
 * Where the i-th of n videos goes on a canvas of width x height: a grid with
 * as many columns as needed to stay close to square, each cell 16:9 inside.
 */
export function cell(i, n, width, height) {
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const w = width / cols;
  const h = height / rows;
  return { x: (i % cols) * w, y: Math.floor(i / cols) * h, w, h };
}

/** Where to draw a video of vw x vh inside a cell, keeping its shape. */
export function fit(vw, vh, c) {
  const scale = Math.min(c.w / vw, c.h / vh);
  const w = vw * scale;
  const h = vh * scale;
  return { x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h };
}

/** The notice everyone sees: true while recording. */
export function noticePayload(recording) {
  return JSON.stringify({ recording: Boolean(recording) });
}

/** true or false from a notice on the recording topic, undefined for anything else. */
export function readNotice({ topic, payload }) {
  if (topic !== TOPIC) return undefined;
  try {
    const body = JSON.parse(payload);
    return typeof body?.recording === 'boolean' ? body.recording : undefined;
  } catch {
    return undefined;
  }
}
