<script lang="ts">
  // The board: tools, colours, pages and the canvas. The strokes live in the
  // lesson's `board` ($state.raw); an effect redraws when it changes.
  //
  // The stroke being drawn is a plain array, not $state: it changes on every
  // mouse move, and only a finished stroke, a page turn or the other side's
  // pointer needs Svelte to update the page.
  import { COLORS, HEIGHT, TOOLS, WIDTH, draw, pageCount, reduce, type Tool } from '#lib/board.ts';
  import type { Lesson } from '#lib/lesson.svelte.ts';

  let { lesson }: { lesson: Lesson } = $props();
  let tool = $state<Tool>('pen');
  let color = $state<string>(COLORS[0]);
  let canvas = $state<HTMLCanvasElement>();
  const pages = $derived(pageCount(lesson.board));
  /** The other side's pointer, when it is on the page shown here. */
  const remotePointer = $derived(lesson.pointer && lesson.pointer.page === lesson.board.page ? lesson.pointer : null);
  let drawing: number[] | null = null;

  /** A pointer event in board coordinates. */
  function at(e: PointerEvent): [number, number] {
    const r = canvas!.getBoundingClientRect();
    const x = Math.min(WIDTH, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * WIDTH)));
    const y = Math.min(HEIGHT, Math.max(0, Math.round(((e.clientY - r.top) / r.height) * HEIGHT)));
    return [x, y];
  }

  function down(e: PointerEvent): void {
    if (lesson.readOnly) return;
    canvas!.setPointerCapture(e.pointerId);
    drawing = at(e);
    redraw();
  }

  function move(e: PointerEvent): void {
    const [x, y] = at(e);
    if (drawing) {
      const [px, py] = drawing.slice(-2) as [number, number];
      // Skip points closer than 3 units: they add bytes, not shape.
      if (Math.hypot(x - px, y - py) >= 3) {
        drawing.push(x, y);
        redraw();
      }
    }
    lesson.sendPointer(x, y);
  }

  function finish(): void {
    const points = drawing;
    drawing = null;
    if (points) lesson.finishStroke(points, tool, color);
  }

  function redraw(): void {
    const el = canvas;
    if (!el) return;
    const scale = devicePixelRatio || 1;
    const w = Math.round(el.clientWidth * scale);
    if (!w) return;
    if (el.width !== w) {
      el.width = w;
      el.height = Math.round((w * HEIGHT) / WIDTH);
    }
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const b = lesson.board;
    const shown = drawing ? reduce(b, { t: 'strokes', s: [{ id: 'preview', page: b.page, tool, color, points: drawing }] }) : b;
    draw(ctx, shown, b.page);
  }

  // Redraw when the board, the tool or the colour changes, and when the canvas is resized.
  $effect(() => {
    void [lesson.board, tool, color];
    redraw();
  });
  $effect(() => {
    if (!canvas) return;
    const resize = new ResizeObserver(redraw);
    resize.observe(canvas);
    return () => resize.disconnect();
  });

  function download(): void {
    const a = document.createElement('a');
    a.href = canvas!.toDataURL('image/png');
    a.download = `${lesson.seat?.room ?? 'lesson'}-page-${lesson.board.page + 1}.png`;
    a.click();
  }
</script>

<section class="board">
  <p class="controls">
    {#each TOOLS as t (t)}
      <button type="button" class="secondary" aria-pressed={tool === t} onclick={() => (tool = t)}>{t}</button>
    {/each}
    {#each COLORS as c (c)}
      <button type="button" class="swatch" aria-label="colour {c}" aria-pressed={color === c} style:background={c} onclick={() => (color = c)}></button>
    {/each}
    <button id="prev" type="button" class="secondary" disabled={lesson.board.page === 0 || lesson.readOnly} onclick={() => lesson.turn(lesson.board.page - 1)}>Previous</button>
    <span id="page">Page {lesson.board.page + 1} of {pages}</span>
    <button id="next" type="button" class="secondary" disabled={lesson.readOnly || lesson.board.page >= 49} onclick={() => lesson.turn(lesson.board.page + 1)}>
      {lesson.board.page + 1 < pages ? 'Next' : 'New page'}
    </button>
    <button id="clear" type="button" class="secondary" disabled={lesson.readOnly} onclick={() => lesson.clearPage()}>Clear page</button>
    <button type="button" class="secondary" onclick={download}>Download PNG</button>
  </p>
  <div class="surface">
    <canvas
      id="board"
      bind:this={canvas}
      data-strokes={lesson.board.strokes.length}
      data-page={lesson.board.page}
      class:readonly={lesson.readOnly}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={finish}
      onpointercancel={finish}
    ></canvas>
    {#if remotePointer}
      {#key remotePointer.n}
        <span class="pointer" style:left="{(remotePointer.x / WIDTH) * 100}%" style:top="{(remotePointer.y / HEIGHT) * 100}%"></span>
      {/key}
    {/if}
  </div>
</section>
