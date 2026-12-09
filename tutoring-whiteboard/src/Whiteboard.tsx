import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { useMessages, useRoom, useRoomEvent } from '@purpleume/react';

import {
  BOARD_TOPIC,
  COLORS,
  decode,
  decodePointer,
  draw,
  EMPTY,
  HEIGHT,
  pack,
  pageCount,
  POINTER_TOPIC,
  pointerPayload,
  reduce,
  TOOLS,
  WIDTH,
  type Board,
  type BoardMessage,
  type Stroke,
  type Tool,
} from './board';
import type { Session } from './session';

export function Whiteboard({ session, readOnly }: { session: Session; readOnly: boolean }) {
  const { room } = useRoom();
  // The other side's pointer: only the newest position matters.
  const pointer = useMessages(POINTER_TOPIC, { limit: 1 });
  const [board, setBoard] = useState<Board>(EMPTY);
  const boardRef = useRef(board);
  boardRef.current = board;
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState<string>(COLORS[0]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<number[] | null>(null);
  const lastPointer = useRef(0);
  const count = useRef(0);

  const apply = useCallback((m: BoardMessage) => setBoard((b) => reduce(b, m)), []);

  /** Sends board messages, one after the other: the room allows 20 a second. */
  const send = useCallback(
    async (payloads: string[], to?: string) => {
      for (const [i, payload] of payloads.entries()) {
        if (i) await new Promise((r) => setTimeout(r, 80));
        await room?.sendMessage(payload, { topic: BOARD_TOPIC, to }).catch((err: Error) => console.warn('not sent:', err.message));
      }
    },
    [room],
  );

  // purpleume:excerpt start
  /** The pen is lifted: the stroke goes on the board and to the other side, whole. */
  function finish() {
    const points = drawing.current;
    drawing.current = null;
    if (!points?.length || readOnly) return;
    const stroke: Stroke = { id: `${session.identity.slice(-12)}-${Date.now().toString(36)}-${count.current++}`, page: board.page, tool, color, points };
    apply({ t: 'strokes', s: [stroke] });
    void send(pack([stroke]));
  }

  // Strokes, clears and page turns of the other side, and a newcomer asking
  // for the board so far.
  useRoomEvent('message', (ev) => {
    if (ev.topic !== BOARD_TOPIC) return;
    const m = decode(ev.payload);
    if (!m) return;
    if (m.t !== 'hello') return apply(m);
    if (!ev.from) return;
    // Everyone else answers, to the newcomer only; repeats are skipped by id.
    const b = boardRef.current;
    void send([...pack(b.strokes), JSON.stringify({ t: 'page', page: b.page })], ev.from.identity);
  });

  // When messages open, and again after a reconnect, ask for what was drawn
  // meanwhile. Strokes already here are skipped by their id.
  useEffect(() => {
    if (pointer.state === 'open') void send([JSON.stringify({ t: 'hello' })]);
  }, [pointer.state, send]);
  // purpleume:excerpt end

  // Redraw when the board, the page or the size changes.
  const redraw = useCallback(() => {
    const el = canvas.current;
    if (!el) return;
    const scale = devicePixelRatio || 1;
    const w = Math.round(el.clientWidth * scale);
    if (el.width !== w) {
      el.width = w;
      el.height = Math.round((w * HEIGHT) / WIDTH);
    }
    const ctx = el.getContext('2d')!;
    const preview = drawing.current;
    const shown = preview ? reduce(board, { t: 'strokes', s: [{ id: 'preview', page: board.page, tool, color, points: preview }] }) : board;
    draw(ctx, shown, board.page);
  }, [board, tool, color]);
  useEffect(() => {
    redraw();
    const observer = new ResizeObserver(redraw);
    if (canvas.current) observer.observe(canvas.current);
    return () => observer.disconnect();
  }, [redraw]);

  /** A pointer event in board coordinates. */
  function at(e: PointerEvent<HTMLCanvasElement>): [number, number] {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(WIDTH, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * WIDTH)));
    const y = Math.min(HEIGHT, Math.max(0, Math.round(((e.clientY - r.top) / r.height) * HEIGHT)));
    return [x, y];
  }

  function onDown(e: PointerEvent<HTMLCanvasElement>) {
    if (readOnly) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = at(e);
    redraw();
  }

  function onMove(e: PointerEvent<HTMLCanvasElement>) {
    const [x, y] = at(e);
    const points = drawing.current;
    if (points) {
      const [px, py] = points.slice(-2);
      // Skip points closer than 3 units: they add bytes, not shape.
      if (Math.hypot(x - px, y - py) >= 3) {
        points.push(x, y);
        redraw();
      }
    }
    // The live pointer: at most ten a second, and not kept anywhere.
    const now = performance.now();
    const payload = pointerPayload(x, y, board.page);
    if (payload && now - lastPointer.current > 100 && pointer.canSend) {
      lastPointer.current = now;
      pointer.send(payload).catch(() => {});
    }
  }

  function turn(page: number) {
    const m: BoardMessage = { t: 'page', page };
    apply(m);
    void send([JSON.stringify(m)]);
  }

  function clearPage() {
    const m: BoardMessage = { t: 'clear', page: board.page };
    apply(m);
    void send([JSON.stringify(m)]);
  }

  function download() {
    const a = document.createElement('a');
    a.href = canvas.current!.toDataURL('image/png');
    a.download = `${session.room}-page-${board.page + 1}.png`;
    a.click();
  }

  const last = pointer.messages.at(-1);
  const remote = last && !last.isLocal ? decodePointer(last.payload) : null;
  const pages = pageCount(board);
  return (
    <section className="board">
      <p className="controls">
        {TOOLS.map((t) => (
          <button key={t} aria-pressed={tool === t} onClick={() => setTool(t)}>
            {t}
          </button>
        ))}
        {COLORS.map((c) => (
          <button key={c} className="swatch" aria-label={`colour ${c}`} aria-pressed={color === c} style={{ background: c }} onClick={() => setColor(c)} />
        ))}
        <button onClick={() => turn(board.page - 1)} disabled={board.page === 0 || readOnly}>
          Previous
        </button>
        <span id="page">
          Page {board.page + 1} of {pages}
        </span>
        <button id="next" onClick={() => turn(board.page + 1)} disabled={readOnly || board.page >= 49}>
          {board.page + 1 < pages ? 'Next' : 'New page'}
        </button>
        <button onClick={clearPage} disabled={readOnly}>
          Clear page
        </button>
        <button onClick={download}>Download PNG</button>
      </p>
      <div className="surface">
        <canvas
          ref={canvas}
          id="board"
          data-strokes={board.strokes.length}
          className={readOnly ? 'readonly' : undefined}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={finish}
          onPointerCancel={finish}
        />
        {last && remote && remote.page === board.page && (
          <span key={last.id} className="pointer" style={{ left: `${(remote.x / WIDTH) * 100}%`, top: `${(remote.y / HEIGHT) * 100}%` }} />
        )}
      </div>
    </section>
  );
}
