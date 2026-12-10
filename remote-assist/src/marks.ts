// The expert's marks on the technician's picture. The expert's console sends
// each mark as a message on the annotate topic, with coordinates as fractions
// (0 to 1) of the video frame and the frame's aspect ratio; this file checks
// a mark and works out where to draw it on the technician's preview. Nothing
// from React Native here, so the tests run it in Node.

export type Arrow = { id: number; kind: 'arrow'; x1: number; y1: number; x2: number; y2: number; aspect: number };
export type Circle = { id: number; kind: 'circle'; x: number; y: number; r: number; aspect: number };
export type Mark = Arrow | Circle;

/** How long a mark stays on the technician's screen. */
export const MARK_MS = 8000;

const frac = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;

/**
 * The mark in a message, or 'clear', or undefined when the payload is not a
 * mark. The payload was written on another device: every number is checked.
 */
export function parseMark(payload: string): Mark | 'clear' | undefined {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(payload);
  } catch {
    return undefined;
  }
  if (!m || typeof m !== 'object') return undefined;
  if (m.kind === 'clear') return 'clear';
  const id = m.id;
  const aspect = m.aspect;
  if (!Number.isInteger(id) || typeof aspect !== 'number' || !(aspect > 0.2 && aspect < 5)) return undefined;
  if (m.kind === 'arrow' && frac(m.x1) && frac(m.y1) && frac(m.x2) && frac(m.y2)) {
    return { id: id as number, kind: 'arrow', x1: m.x1, y1: m.y1, x2: m.x2, y2: m.y2, aspect };
  }
  if (m.kind === 'circle' && frac(m.x) && frac(m.y) && typeof m.r === 'number' && m.r > 0 && m.r <= 0.5) {
    return { id: id as number, kind: 'circle', x: m.x, y: m.y, r: m.r, aspect };
  }
  return undefined;
}

export type Rect = { x: number; y: number; w: number; h: number };

/** Where a frame of this aspect ratio sits in a view, fitted whole (`objectFit: 'contain'`). */
export function contentRect(viewW: number, viewH: number, aspect: number): Rect {
  if (viewW / viewH > aspect) {
    const w = viewH * aspect;
    return { x: (viewW - w) / 2, y: 0, w, h: viewH };
  }
  const h = viewW / aspect;
  return { x: 0, y: (viewH - h) / 2, w: viewW, h };
}

/** A straight line as a rotated view: its centre, length and angle in degrees. */
export type Line = { cx: number; cy: number; length: number; angle: number };

function line(x1: number, y1: number, x2: number, y2: number): Line {
  return { cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, length: Math.hypot(x2 - x1, y2 - y1), angle: (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI };
}

/** An arrow in view pixels: the shaft and the two strokes of its head, at the end point. */
export function arrowLines(a: Arrow, rect: Rect): Line[] {
  const x1 = rect.x + a.x1 * rect.w;
  const y1 = rect.y + a.y1 * rect.h;
  const x2 = rect.x + a.x2 * rect.w;
  const y2 = rect.y + a.y2 * rect.h;
  const theta = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.min(28, Math.hypot(x2 - x1, y2 - y1) / 2);
  const wing = (turn: number) => line(x2, y2, x2 - head * Math.cos(theta + turn), y2 - head * Math.sin(theta + turn));
  return [line(x1, y1, x2, y2), wing(Math.PI / 6), wing(-Math.PI / 6)];
}

/** A circle in view pixels: its box. The radius is a fraction of the frame's width. */
export function circleBox(c: Circle, rect: Rect): Rect {
  const r = c.r * rect.w;
  return { x: rect.x + c.x * rect.w - r, y: rect.y + c.y * rect.h - r, w: 2 * r, h: 2 * r };
}

/** The marks on the screen: added from messages, gone after MARK_MS or on clear. */
export class Marks {
  private list: { mark: Mark; until: number }[] = [];

  apply(m: Mark | 'clear', now: number): void {
    if (m === 'clear') this.list = [];
    else this.list = [...this.list.filter((x) => x.mark.id !== m.id), { mark: m, until: now + MARK_MS }].slice(-20);
  }

  current(now: number): Mark[] {
    this.list = this.list.filter((x) => x.until > now);
    return this.list.map((x) => x.mark);
  }

  /** The newest mark, for Got it. */
  latest(now: number): Mark | undefined {
    return this.current(now).at(-1);
  }
}
