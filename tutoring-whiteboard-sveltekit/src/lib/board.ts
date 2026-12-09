// The whiteboard as plain data and functions, tested without a browser
// (test/board.test.ts). The canvas only draws what is here.
//
// A stroke is sent once, whole, when the pen is lifted: one message instead
// of one per mouse move. Every stroke has an id, so receiving it twice (after
// a reconnect, or from the late joiner's catch-up) changes nothing.

export const BOARD_TOPIC = 'board';
export const POINTER_TOPIC = 'pointer';
/** Board coordinates: points are whole numbers in this space, whatever the screen size. */
export const WIDTH = 1600;
export const HEIGHT = 1000;
/** Room messages carry at most 4,096 bytes; stay below with some margin. */
export const MAX_PAYLOAD = 3800;
export const COLORS = ['#1f2933', '#d64545', '#2563eb', '#16a34a', '#f59e0b'] as const;
export const TOOLS = ['pen', 'highlighter', 'eraser'] as const;
export type Tool = (typeof TOOLS)[number];

export interface Stroke {
  readonly id: string;
  readonly page: number;
  readonly tool: Tool;
  readonly color: string;
  /** x0, y0, x1, y1, ... in board coordinates. */
  readonly points: readonly number[];
}

export interface Board {
  readonly strokes: readonly Stroke[];
  /** The page both sides look at. */
  readonly page: number;
}

export type BoardMessage =
  | { readonly t: 'strokes'; readonly s: readonly Stroke[] }
  | { readonly t: 'clear'; readonly page: number }
  | { readonly t: 'page'; readonly page: number }
  /** A newcomer asks for the board so far. */
  | { readonly t: 'hello' };

export const EMPTY: Board = { strokes: [], page: 0 };
const MAX_PAGES = 50;

/** Applies a message; strokes already on the board are skipped. */
export function reduce(board: Board, m: BoardMessage): Board {
  switch (m.t) {
    case 'strokes': {
      const have = new Set(board.strokes.map((s) => s.id));
      const fresh = m.s.filter((s) => !have.has(s.id) && have.add(s.id));
      return fresh.length ? { ...board, strokes: [...board.strokes, ...fresh] } : board;
    }
    case 'clear':
      return { ...board, strokes: board.strokes.filter((s) => s.page !== m.page) };
    case 'page':
      return { ...board, page: m.page };
    default:
      return board;
  }
}

export function pageCount(board: Board): number {
  return Math.max(board.page, ...board.strokes.map((s) => s.page)) + 1;
}

/**
 * A long stroke, cut into pieces that each fit one message. Neighbouring
 * pieces share a point, so the line has no gaps.
 */
export function splitStroke(stroke: Stroke, maxPoints = 300): Stroke[] {
  const n = stroke.points.length / 2;
  if (n <= maxPoints) return [stroke];
  const out: Stroke[] = [];
  for (let start = 0, i = 0; start < n - 1; start += maxPoints - 1, i++) {
    const end = Math.min(n, start + maxPoints);
    out.push({ ...stroke, id: `${stroke.id}.${i}`, points: stroke.points.slice(start * 2, end * 2) });
  }
  return out;
}

/** Strokes packed into as few `strokes` messages as fit MAX_PAYLOAD bytes each. */
export function pack(strokes: readonly Stroke[], maxBytes = MAX_PAYLOAD): string[] {
  const out: string[] = [];
  let batch: Stroke[] = [];
  const text = (s: readonly Stroke[]) => JSON.stringify({ t: 'strokes', s });
  for (const piece of strokes.flatMap((s) => splitStroke(s))) {
    if (batch.length && new TextEncoder().encode(text([...batch, piece])).length > maxBytes) {
      out.push(text(batch));
      batch = [];
    }
    batch.push(piece);
  }
  if (batch.length) out.push(text(batch));
  return out;
}

/** The fields a message may have, all unchecked. */
type Fields = { [K in 'id' | 'page' | 'tool' | 'color' | 'points' | 't' | 's']?: unknown };

const isInt = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

function checkStroke(v: unknown): Stroke | null {
  if (typeof v !== 'object' || v === null) return null;
  const s = v as Fields;
  if (typeof s.id !== 'string' || !/^[\w.-]{1,64}$/.test(s.id) || !isInt(s.page, MAX_PAGES - 1)) return null;
  if (!TOOLS.includes(s.tool as Tool) || !COLORS.includes(s.color as (typeof COLORS)[number])) return null;
  const p = s.points;
  if (!Array.isArray(p) || p.length < 2 || p.length % 2 || !p.every((n, i) => isInt(n, i % 2 ? HEIGHT : WIDTH))) return null;
  return { id: s.id, page: s.page, tool: s.tool as Tool, color: s.color as string, points: p };
}

/** A board message of the other side, checked, or null: payloads come from another browser. */
export function decode(payload: string): BoardMessage | null {
  let m: Fields;
  try {
    m = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null) return null;
  if (m.t === 'hello') return { t: 'hello' };
  if ((m.t === 'clear' || m.t === 'page') && isInt(m.page, MAX_PAGES - 1)) return { t: m.t, page: m.page };
  if (m.t === 'strokes' && Array.isArray(m.s)) {
    const s = m.s.map(checkStroke);
    return s.every(Boolean) ? { t: 'strokes', s: s as Stroke[] } : null;
  }
  return null;
}

/** A pointer position, rounded to board coordinates, or null when it is outside. */
export function pointerPayload(x: number, y: number, page: number): string | null {
  const px = Math.round(x);
  const py = Math.round(y);
  return isInt(px, WIDTH) && isInt(py, HEIGHT) ? JSON.stringify({ x: px, y: py, page }) : null;
}

export function decodePointer(payload: string): { x: number; y: number; page: number } | null {
  try {
    const m = JSON.parse(payload);
    return isInt(m?.x, WIDTH) && isInt(m?.y, HEIGHT) && isInt(m?.page, MAX_PAGES - 1) ? { x: m.x, y: m.y, page: m.page } : null;
  } catch {
    return null;
  }
}

/** Draws one page on a canvas of any size. */
export function draw(ctx: CanvasRenderingContext2D, board: Board, page: number): void {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  const k = width / WIDTH;
  for (const s of board.strokes) {
    if (s.page !== page) continue;
    ctx.save();
    ctx.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.globalAlpha = s.tool === 'highlighter' ? 0.35 : 1;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = (s.tool === 'pen' ? 4 : s.tool === 'highlighter' ? 22 : 36) * k;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const p = s.points as number[]; // decode checked: an even number of points, at least two
    ctx.moveTo(p[0]! * k, p[1]! * k);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i]! * k, p[i + 1]! * k);
    if (p.length === 2) ctx.lineTo(p[0]! * k + 0.1, p[1]! * k);
    ctx.stroke();
    ctx.restore();
  }
}
