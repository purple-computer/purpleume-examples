<script setup lang="ts">
// The board: tools, colours, pages and the canvas. The strokes live in the
// lesson's `board` ref (useLesson); a watcher redraws when it changes.
//
// The stroke being drawn is a plain array, not a ref: it changes on every
// mouse move, and only a finished stroke, a page turn or the other side's
// pointer needs Vue to update the page.
import { COLORS, HEIGHT, TOOLS, WIDTH, draw, pageCount, reduce, type Tool } from '~/lib/board';
import type { Lesson } from '~/composables/useLesson';

const props = defineProps<{ lesson: Lesson }>();
const lesson = props.lesson;
const board = lesson.board;
const tool = ref<Tool>('pen');
const color = ref<string>(COLORS[0]);
const pages = computed(() => pageCount(board.value));
/** The other side's pointer, when it is on the page shown here. */
const remotePointer = computed(() => {
  const p = lesson.pointer.value;
  return p && p.page === board.value.page ? p : null;
});
const canvas = useTemplateRef<HTMLCanvasElement>('canvas');
let drawing: number[] | null = null;

/** A pointer event in board coordinates. */
function at(e: PointerEvent): [number, number] {
  const r = canvas.value!.getBoundingClientRect();
  const x = Math.min(WIDTH, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * WIDTH)));
  const y = Math.min(HEIGHT, Math.max(0, Math.round(((e.clientY - r.top) / r.height) * HEIGHT)));
  return [x, y];
}

function down(e: PointerEvent): void {
  if (lesson.readOnly.value) return;
  canvas.value!.setPointerCapture(e.pointerId);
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
  if (points) lesson.finishStroke(points, tool.value, color.value);
}

function redraw(): void {
  const el = canvas.value;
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
  const b = board.value;
  const shown = drawing ? reduce(b, { t: 'strokes', s: [{ id: 'preview', page: b.page, tool: tool.value, color: color.value, points: drawing }] }) : b;
  draw(ctx, shown, b.page);
}

watch([board, tool, color], redraw);
let resize: ResizeObserver | undefined;
onMounted(() => {
  resize = new ResizeObserver(redraw);
  resize.observe(canvas.value!);
  redraw();
});
onBeforeUnmount(() => resize?.disconnect());

function download(): void {
  const a = document.createElement('a');
  a.href = canvas.value!.toDataURL('image/png');
  a.download = `${lesson.seat.value?.room ?? 'lesson'}-page-${board.value.page + 1}.png`;
  a.click();
}
</script>

<template>
  <section class="board">
    <p class="controls">
      <button v-for="t in TOOLS" :key="t" type="button" class="secondary" :aria-pressed="tool === t" @click="tool = t">{{ t }}</button>
      <button v-for="c in COLORS" :key="c" type="button" class="swatch" :aria-label="`colour ${c}`" :aria-pressed="color === c" :style="{ background: c }" @click="color = c" />
      <button id="prev" type="button" class="secondary" :disabled="board.page === 0 || lesson.readOnly.value" @click="lesson.turn(board.page - 1)">Previous</button>
      <span id="page">Page {{ board.page + 1 }} of {{ pages }}</span>
      <button id="next" type="button" class="secondary" :disabled="lesson.readOnly.value || board.page >= 49" @click="lesson.turn(board.page + 1)">
        {{ board.page + 1 < pages ? 'Next' : 'New page' }}
      </button>
      <button id="clear" type="button" class="secondary" :disabled="lesson.readOnly.value" @click="lesson.clearPage()">Clear page</button>
      <button type="button" class="secondary" @click="download">Download PNG</button>
    </p>
    <div class="surface">
      <canvas
        id="board"
        ref="canvas"
        :data-strokes="board.strokes.length"
        :data-page="board.page"
        :class="{ readonly: lesson.readOnly.value }"
        @pointerdown="down"
        @pointermove="move"
        @pointerup="finish"
        @pointercancel="finish"
      />
      <span v-if="remotePointer" :key="remotePointer.n" class="pointer" :style="{ left: `${(remotePointer.x / WIDTH) * 100}%`, top: `${(remotePointer.y / HEIGHT) * 100}%` }" />
    </div>
  </section>
</template>
