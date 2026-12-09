// Which simulcast layer a viewer is getting, worked out from what arrives.
// Plain functions, so the tests can run them in Node.

/** The values RemoteTrackPublication.setQuality takes, in menu order. */
export const QUALITIES = Object.freeze(['auto', 'high', 'medium', 'low']);

const NAMES = { q: 'quarter', h: 'half', f: 'full' };

/**
 * The layer whose height is closest to the height of the frames arriving
 * (`video.videoHeight`). `layers` is the publication's `layers`, lowest
 * first; undefined for a track sent as one encoding. The heights there are a
 * hint (the encoder may scale a layer down), so this is an estimate.
 */
export function layerOf(receivedHeight, layers) {
  if (!layers?.length) return { rid: null, name: 'single encoding', top: true };
  if (!receivedHeight) return null;
  let best = layers[0];
  for (const layer of layers) {
    if (!layer.height) continue;
    if (Math.abs(layer.height - receivedHeight) < Math.abs((best.height ?? Infinity) - receivedHeight)) best = layer;
  }
  return { rid: best.rid, name: NAMES[best.rid] ?? best.rid, top: best === layers[layers.length - 1] };
}

/** The overlay's state: 'paused' (grey), 'top' (green), 'lower' (amber) or 'waiting'. */
export function stateOf({ paused, layer }) {
  if (paused) return 'paused';
  if (!layer) return 'waiting';
  return layer.top ? 'top' : 'lower';
}

/** One line for the overlay, for example "640×360 · half layer · asked: medium". */
export function overlayText({ width, height, layer, quality, paused }) {
  if (paused) return 'Paused: your connection cannot carry this video';
  if (!height) return `Waiting for video · asked: ${quality}`;
  const which = layer?.rid ? `${layer.name} layer` : layer?.name ?? '';
  return [`${width}×${height}`, which, `asked: ${quality}`].filter(Boolean).join(' · ');
}

/** The publisher's layers as text, for example "q 320×180, h 640×360, f 1280×720". */
export function layersText(layers) {
  if (!layers?.length) return 'one encoding (no simulcast)';
  return layers.map((l) => `${l.rid} ${l.width ?? '?'}×${l.height ?? '?'}`).join(', ');
}

/** Bits per second as "1.2 Mbit/s" or "350 kbit/s". */
export function rate(bps) {
  if (!Number.isFinite(bps)) return '-';
  return bps >= 1e6 ? `${(bps / 1e6).toFixed(1)} Mbit/s` : `${Math.round(bps / 1e3)} kbit/s`;
}
