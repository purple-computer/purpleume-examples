// The whiteboard as plain data and functions, tested without a browser
// (test/board.test.mjs). The canvas only draws what is here.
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
export const COLORS = ['#1f2933', '#d64545', '#2563eb', '#16a34a', '#f59e0b'];
export const TOOLS = ['pen', 'highlighter', 'eraser'];
export const MAX_PAGES = 50;

/**
 * @typedef {{ id: string, page: number, tool: string, color: string, points: number[] }} Stroke
 *   points are x0, y0, x1, y1, ... in board coordinates.
 * @typedef {{ strokes: Stroke[], page: number }} Board
 * @typedef {{ t: 'strokes', s: Stroke[] } | { t: 'clear', page: number } | { t: 'page', page: number } | { t: 'hello' }} BoardMessage
 *   hello: a newcomer asks for the board so far.
 */

/** @type {Board} */
export const EMPTY = Object.freeze({ strokes: [], page: 0 });

/** Applies a message and returns the new board; strokes already on the board are skipped. */
export function reduce(board, m) {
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

export function pageCount(board) {
  return Math.max(board.page, ...board.strokes.map((s) => s.page)) + 1;
}

/**
 * A long stroke, cut into pieces that each fit one message. Neighbouring
 * pieces share a point, so the line has no gaps.
 */
export function splitStroke(stroke, maxPoints = 300) {
  const n = stroke.points.length / 2;
  if (n <= maxPoints) return [stroke];
  const out = [];
  for (let start = 0, i = 0; start < n - 1; start += maxPoints - 1, i++) {
    const end = Math.min(n, start + maxPoints);
    out.push({ ...stroke, id: `${stroke.id}.${i}`, points: stroke.points.slice(start * 2, end * 2) });
  }
  return out;
}

/** Strokes packed into as few `strokes` messages as fit maxBytes each. */
export function pack(strokes, maxBytes = MAX_PAYLOAD) {
  const out = [];
  let batch = [];
  const text = (s) => JSON.stringify({ t: 'strokes', s });
  const bytes = (s) => new TextEncoder().encode(s).length;
  for (const piece of strokes.flatMap((s) => splitStroke(s))) {
    if (batch.length && bytes(text([...batch, piece])) > maxBytes) {
      out.push(text(batch));
      batch = [];
    }
    batch.push(piece);
  }
  if (batch.length) out.push(text(batch));
  return out;
}

const isInt = (v, max) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

function checkStroke(v) {
  if (typeof v !== 'object' || v === null) return null;
  if (typeof v.id !== 'string' || !/^[\w.-]{1,64}$/.test(v.id) || !isInt(v.page, MAX_PAGES - 1)) return null;
  if (!TOOLS.includes(v.tool) || !COLORS.includes(v.color)) return null;
  const p = v.points;
  if (!Array.isArray(p) || p.length < 2 || p.length % 2 || !p.every((n, i) => isInt(n, i % 2 ? HEIGHT : WIDTH))) return null;
  return { id: v.id, page: v.page, tool: v.tool, color: v.color, points: p };
}

/** A board message of the other side, checked, or null: payloads come from another browser. */
export function decode(payload) {
  let m;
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
    return s.every(Boolean) ? { t: 'strokes', s } : null;
  }
  return null;
}

/** A pointer position, rounded to board coordinates, or null when it is outside. */
export function pointerPayload(x, y, page) {
  const px = Math.round(x);
  const py = Math.round(y);
  return isInt(px, WIDTH) && isInt(py, HEIGHT) ? JSON.stringify({ x: px, y: py, page }) : null;
}

export function decodePointer(payload) {
  try {
    const m = JSON.parse(payload);
    return isInt(m?.x, WIDTH) && isInt(m?.y, HEIGHT) && isInt(m?.page, MAX_PAGES - 1) ? { x: m.x, y: m.y, page: m.page } : null;
  } catch {
    return null;
  }
}

/** Draws one page on a canvas of any size. */
export function draw(ctx, board, page) {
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
    ctx.moveTo(s.points[0] * k, s.points[1] * k);
    for (let i = 2; i < s.points.length; i += 2) ctx.lineTo(s.points[i] * k, s.points[i + 1] * k);
    if (s.points.length === 2) ctx.lineTo(s.points[0] * k + 0.1, s.points[1] * k);
    ctx.stroke();
    ctx.restore();
  }
}
