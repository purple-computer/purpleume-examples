// Words and small helpers for the quality controls. Nothing here talks to
// purpleUMe.
import type { TrackLayer, VideoQuality } from '@purpleume/rtc';

/** The choices of the menu, in the SDK's terms. */
export const QUALITIES: readonly { value: VideoQuality; label: string }[] = [
  { value: 'auto', label: 'Auto (what the connection carries)' },
  { value: 'high', label: 'High (full size)' },
  { value: 'medium', label: 'Medium (half size)' },
  { value: 'low', label: 'Low (smallest layer)' },
];

/** "1280x720" style, or "-" before the first frame. */
export function sizeText(width: number, height: number): string {
  return width > 0 && height > 0 ? `${width}x${height}` : '-';
}

/** A short name for a received height: 720p, 360p, 180p... */
export function heightName(height: number): string {
  return height > 0 ? `${height}p` : 'no video';
}

/** What the publisher sends: "3 layers: q 320x180, h 640x360, f 1280x720", or one encoding. */
export function layersText(layers: readonly TrackLayer[] | undefined): string {
  if (!layers || layers.length === 0) return 'one encoding (no simulcast)';
  const parts = layers.map((l) => `${l.rid} ${l.width && l.height ? sizeText(l.width, l.height) : '?'}`);
  return `${layers.length} layers: ${parts.join(', ')}`;
}

/**
 * The layer a quality cap allows at most, by rid: `low` the smallest, `medium`
 * half size, `high` and `auto` full size. The server may forward less when
 * the viewer's downlink is short; the frame size that arrives is the truth.
 */
export function capLayer(quality: VideoQuality, layers: readonly TrackLayer[] | undefined): TrackLayer | undefined {
  if (!layers || layers.length === 0) return undefined;
  if (quality === 'low') return layers[0];
  if (quality === 'medium') return layers.find((l) => l.rid === 'h') ?? layers[0];
  return layers[layers.length - 1];
}

/** The rid whose height is nearest to what arrives, to name the received layer. */
export function receivedRid(height: number, layers: readonly TrackLayer[] | undefined): string | undefined {
  if (!layers || height <= 0) return undefined;
  let best: TrackLayer | undefined;
  for (const l of layers) {
    if (!l.height) continue;
    if (!best || Math.abs(l.height - height) < Math.abs(best.height! - height)) best = l;
  }
  return best?.rid;
}
