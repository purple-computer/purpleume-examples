// The board on the page: drawing on the canvas, sending each stroke when the
// pen is lifted, receiving the other side's strokes, the catch-up for a
// newcomer, the pointer, pages, Clear page and Download PNG.
import { PurpleumeError } from '@purpleume/rtc';

import {
  BOARD_TOPIC,
  COLORS,
  decode,
  decodePointer,
  draw,
  EMPTY,
  HEIGHT,
  MAX_PAGES,
  pack,
  pageCount,
  POINTER_TOPIC,
  pointerPayload,
  reduce,
  TOOLS,
  WIDTH,
} from './board.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Connects the board in `root` (see lesson.html) to a joined room.
 * Returns { setReadOnly(boolean), destroy() }.
 */
export function createWhiteboard(root, room, { identity, roomName }) {
  const canvas = root.querySelector('#board');
  const pointerEl = root.querySelector('.pointer');
  const ctx = canvas.getContext('2d');
  let board = EMPTY;
  let tool = 'pen';
  let color = COLORS[0];
  let readOnly = false;
  let drawing = null; // the points of the stroke being drawn
  let lastPointer = 0;
  let count = 0;

  function apply(m) {
    board = reduce(board, m);
    render();
  }

  /** Sends one board message, once more after a moment if messages were not connected yet. */
  async function sendOne(payload, topic, to) {
    try {
      await room.sendMessage(payload, { topic, to });
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
      await sleep(500);
      await room.sendMessage(payload, { topic, to });
    }
  }

  /** Sends board messages, one after the other: the room allows 20 a second. */
  async function send(payloads, to) {
    for (const [i, payload] of payloads.entries()) {
      if (i) await sleep(80);
      await sendOne(payload, BOARD_TOPIC, to ? [to] : undefined).catch((err) => console.warn('not sent:', err.message));
    }
  }

  // purpleume:excerpt start
  /** The pen is lifted: the stroke goes on the board and to the other side, whole. */
  function finish() {
    const points = drawing;
    drawing = null;
    if (!points?.length || readOnly) return render();
    const stroke = { id: `${identity.slice(-12)}-${Date.now().toString(36)}-${count++}`, page: board.page, tool, color, points };
    apply({ t: 'strokes', s: [stroke] });
    void send(pack([stroke]));
  }

  // Strokes, clears and page turns of the other side, a newcomer asking for
  // the board so far, and the other side's pointer.
  function onMessage({ topic, payload, from }) {
    if (topic === POINTER_TOPIC) return showPointer(payload, from);
    if (topic !== BOARD_TOPIC) return;
    const m = decode(payload);
    if (!m) return;
    if (m.t !== 'hello') return apply(m);
    if (!from) return;
    // Everyone else answers, to the newcomer only; repeats are skipped by id.
    void send([...pack(board.strokes), JSON.stringify({ t: 'page', page: board.page })], from.identity);
  }

  // When messages open, and again after a reconnect, ask for what was drawn
  // meanwhile. Strokes already here are skipped by their id.
  function onMessagesState({ state }) {
    if (state === 'open') void send([JSON.stringify({ t: 'hello' })]);
  }
  // purpleume:excerpt end

  // The other side's pointer: only the newest position matters, and nothing
  // keeps it. A new element restarts the fade-out animation.
  function showPointer(payload, from) {
    const p = from ? decodePointer(payload) : null;
    pointerEl.hidden = !p || p.page !== board.page;
    if (pointerEl.hidden) return;
    pointerEl.style.left = `${(p.x / WIDTH) * 100}%`;
    pointerEl.style.top = `${(p.y / HEIGHT) * 100}%`;
    pointerEl.style.animation = 'none';
    void pointerEl.offsetWidth;
    pointerEl.style.animation = '';
  }

  // Drawing -------------------------------------------------------------

  function render() {
    const scale = devicePixelRatio || 1;
    const w = Math.round(canvas.clientWidth * scale);
    if (w && canvas.width !== w) {
      canvas.width = w;
      canvas.height = Math.round((w * HEIGHT) / WIDTH);
    }
    const shown = drawing ? reduce(board, { t: 'strokes', s: [{ id: 'preview', page: board.page, tool, color, points: drawing }] }) : board;
    draw(ctx, shown, board.page);
    canvas.dataset.strokes = String(board.strokes.length);
    canvas.classList.toggle('readonly', readOnly);

    const pages = pageCount(board);
    root.querySelector('#page').textContent = `Page ${board.page + 1} of ${pages}`;
    root.querySelector('#prev').disabled = board.page === 0 || readOnly;
    const next = root.querySelector('#next');
    next.disabled = readOnly || board.page >= MAX_PAGES - 1;
    next.textContent = board.page + 1 < pages ? 'Next' : 'New page';
    root.querySelector('#clear').disabled = readOnly;
    for (const b of root.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    for (const b of root.querySelectorAll('[data-color]')) b.setAttribute('aria-pressed', String(b.dataset.color === color));
  }

  /** A pointer event in board coordinates. */
  function at(e) {
    const r = canvas.getBoundingClientRect();
    const x = Math.min(WIDTH, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * WIDTH)));
    const y = Math.min(HEIGHT, Math.max(0, Math.round(((e.clientY - r.top) / r.height) * HEIGHT)));
    return [x, y];
  }

  function onDown(e) {
    if (readOnly) return;
    canvas.setPointerCapture(e.pointerId);
    drawing = at(e);
    render();
  }

  function onMove(e) {
    const [x, y] = at(e);
    if (drawing) {
      const [px, py] = drawing.slice(-2);
      // Skip points closer than 3 units: they add bytes, not shape.
      if (Math.hypot(x - px, y - py) >= 3) {
        drawing.push(x, y);
        render();
      }
    }
    // The live pointer: at most ten a second, and only while messages are open.
    const now = performance.now();
    const payload = pointerPayload(x, y, board.page);
    if (payload && now - lastPointer > 100 && room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages) {
      lastPointer = now;
      room.sendMessage(payload, { topic: POINTER_TOPIC }).catch(() => {});
    }
  }

  function turn(page) {
    const m = { t: 'page', page };
    apply(m);
    void send([JSON.stringify(m)]);
  }

  function clearPage() {
    const m = { t: 'clear', page: board.page };
    apply(m);
    void send([JSON.stringify(m)]);
  }

  function download() {
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${roomName}-page-${board.page + 1}.png`;
    a.click();
  }

  // The tool and colour buttons.
  const tools = root.querySelector('#tools');
  for (const t of TOOLS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.tool = t;
    b.textContent = t;
    b.onclick = () => { tool = t; render(); };
    tools.append(b);
  }
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.dataset.color = c;
    b.style.background = c;
    b.setAttribute('aria-label', `colour ${c}`);
    b.onclick = () => { color = c; render(); };
    tools.append(b);
  }
  root.querySelector('#prev').onclick = () => turn(board.page - 1);
  root.querySelector('#next').onclick = () => turn(board.page + 1);
  root.querySelector('#clear').onclick = clearPage;
  root.querySelector('#download').onclick = download;
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  const observer = new ResizeObserver(render);
  observer.observe(canvas);

  room.on('message', onMessage);
  room.on('messagesState', onMessagesState);
  // Messages may already be open by the time the board is set up.
  if (room.messagesState === 'open') onMessagesState({ state: 'open' });
  render();

  return {
    setReadOnly(value) {
      readOnly = value;
      if (readOnly) drawing = null;
      render();
    },
    /** For the browser console and tests: the board as data. */
    get board() {
      return board;
    },
    destroy() {
      observer.disconnect();
      room.off?.('message', onMessage);
      room.off?.('messagesState', onMessagesState);
      tools.replaceChildren();
      board = EMPTY;
      render();
    },
  };
}
