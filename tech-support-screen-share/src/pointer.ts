// The agent's pointer: a click on the shared screen, sent as fractions of the
// picture, drawn at the same fractions of the customer's own preview of what
// they share. Fractions, because the two sides show the picture at
// different sizes.

/** The topic of the pointer messages. */
export const POINTER_TOPIC = 'pointer';
/** How long the marker stays on the customer's page. */
export const POINTER_MS = 4000;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where the picture is inside a <video> with object-fit: contain: the video
 * keeps its proportions, so there are bars above and below or on the sides.
 */
export function contentBox(elementWidth: number, elementHeight: number, videoWidth: number, videoHeight: number): Box | null {
  if (!elementWidth || !elementHeight || !videoWidth || !videoHeight) return null;
  const scale = Math.min(elementWidth / videoWidth, elementHeight / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return { left: (elementWidth - width) / 2, top: (elementHeight - height) / 2, width, height };
}

/** A click at (x, y) in the element, as fractions of the picture; null on the bars. */
export function toFraction(x: number, y: number, box: Box | null): { x: number; y: number } | null {
  if (!box) return null;
  const fx = (x - box.left) / box.width;
  const fy = (y - box.top) / box.height;
  if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return null;
  return { x: Math.round(fx * 1000) / 1000, y: Math.round(fy * 1000) / 1000 };
}

export function encodePointer(p: { x: number; y: number }): string {
  return JSON.stringify({ x: p.x, y: p.y });
}

/**
 * A received pointer, or null. Only agents may point: `from` is filled in by
 * purpleUMe's servers, so check it.
 */
export function decodePointer(payload: string, from: { identity: string } | undefined): { x: number; y: number } | null {
  if (!from?.identity.startsWith('agent-')) return null;
  try {
    const v = JSON.parse(payload) as { x?: unknown; y?: unknown } | null;
    const ok = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 1;
    return v && ok(v.x) && ok(v.y) ? { x: v.x, y: v.y } : null;
  } catch {
    return null;
  }
}
