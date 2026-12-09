// The board: tools, colours, pages and the canvas. The strokes live in
// LessonRoomService.board (a signal); an effect redraws when it changes.
//
// Pointer moves fire many times a second. Their listeners are added with
// addEventListener instead of template bindings, so a move does not schedule
// change detection: only a finished stroke, a page turn or the other side's
// pointer changes a signal.
import { Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, signal, viewChild } from '@angular/core';

import { COLORS, HEIGHT, TOOLS, WIDTH, draw, pageCount, reduce, type Tool } from './board';
import { LessonRoomService } from './lesson-room.service';

@Component({
  selector: 'app-whiteboard',
  template: `
    <section class="board">
      <p class="controls">
        @for (t of tools; track t) {
          <button type="button" class="secondary" [attr.aria-pressed]="tool() === t" (click)="tool.set(t)">{{ t }}</button>
        }
        @for (c of colors; track c) {
          <button type="button" class="swatch" [attr.aria-label]="'colour ' + c" [attr.aria-pressed]="color() === c" [style.background]="c" (click)="color.set(c)"></button>
        }
        <button type="button" class="secondary" (click)="lesson.turn(board().page - 1)" [disabled]="board().page === 0 || lesson.readOnly()">Previous</button>
        <span id="page">Page {{ board().page + 1 }} of {{ pages() }}</span>
        <button id="next" type="button" class="secondary" (click)="lesson.turn(board().page + 1)" [disabled]="lesson.readOnly() || board().page >= 49">
          {{ board().page + 1 < pages() ? 'Next' : 'New page' }}
        </button>
        <button type="button" class="secondary" (click)="lesson.clearPage()" [disabled]="lesson.readOnly()">Clear page</button>
        <button type="button" class="secondary" (click)="download()">Download PNG</button>
      </p>
      <div class="surface">
        <canvas #canvas id="board" [attr.data-strokes]="board().strokes.length" [class.readonly]="lesson.readOnly()"></canvas>
        @if (remotePointer(); as p) {
          @for (n of [p.n]; track n) {
            <span class="pointer" [style.left.%]="(p.x / width) * 100" [style.top.%]="(p.y / height) * 100"></span>
          }
        }
      </div>
    </section>
  `,
})
export class WhiteboardComponent {
  readonly lesson = inject(LessonRoomService);
  readonly tools = TOOLS;
  readonly colors = COLORS;
  readonly width = WIDTH;
  readonly height = HEIGHT;
  readonly tool = signal<Tool>('pen');
  readonly color = signal<string>(COLORS[0]);
  readonly board = this.lesson.board;
  readonly pages = computed(() => pageCount(this.board()));
  /** The other side's pointer, when it is on the page shown here. */
  readonly remotePointer = computed(() => {
    const p = this.lesson.pointer();
    return p && p.page === this.board().page ? p : null;
  });
  /** The canvas, undefined before the first render. */
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  /** The stroke being drawn, in board coordinates; not a signal, it changes on every move. */
  #drawing: number[] | null = null;

  constructor() {
    // Redraw when the board, the tool or the colour changes.
    effect(() => {
      this.board();
      this.tool();
      this.color();
      this.#redraw();
    });
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const el = this.canvas()!.nativeElement;
      const resize = new ResizeObserver(() => this.#redraw());
      resize.observe(el);
      const listeners: [string, (e: PointerEvent) => void][] = [
        ['pointerdown', (e) => this.#down(e)],
        ['pointermove', (e) => this.#move(e)],
        ['pointerup', () => this.#finish()],
        ['pointercancel', () => this.#finish()],
      ];
      for (const [name, fn] of listeners) el.addEventListener(name, fn as EventListener);
      destroyRef.onDestroy(() => {
        resize.disconnect();
        for (const [name, fn] of listeners) el.removeEventListener(name, fn as EventListener);
      });
    });
  }

  /** A pointer event in board coordinates. */
  #at(e: PointerEvent): [number, number] {
    const r = this.canvas()!.nativeElement.getBoundingClientRect();
    const x = Math.min(WIDTH, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * WIDTH)));
    const y = Math.min(HEIGHT, Math.max(0, Math.round(((e.clientY - r.top) / r.height) * HEIGHT)));
    return [x, y];
  }

  #down(e: PointerEvent): void {
    if (this.lesson.readOnly()) return;
    this.canvas()!.nativeElement.setPointerCapture(e.pointerId);
    this.#drawing = this.#at(e);
    this.#redraw();
  }

  #move(e: PointerEvent): void {
    const [x, y] = this.#at(e);
    const points = this.#drawing;
    if (points) {
      const [px, py] = points.slice(-2);
      // Skip points closer than 3 units: they add bytes, not shape.
      if (Math.hypot(x - px, y - py) >= 3) {
        points.push(x, y);
        this.#redraw();
      }
    }
    this.lesson.sendPointer(x, y);
  }

  #finish(): void {
    const points = this.#drawing;
    this.#drawing = null;
    if (points) this.lesson.finishStroke(points, this.tool(), this.color());
  }

  #redraw(): void {
    const el = this.canvas()?.nativeElement;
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
    const board = this.board();
    const preview = this.#drawing;
    const shown = preview ? reduce(board, { t: 'strokes', s: [{ id: 'preview', page: board.page, tool: this.tool(), color: this.color(), points: preview }] }) : board;
    draw(ctx, shown, board.page);
  }

  download(): void {
    const a = document.createElement('a');
    a.href = this.canvas()!.nativeElement.toDataURL('image/png');
    a.download = `${this.lesson.seat()?.room ?? 'lesson'}-page-${this.board().page + 1}.png`;
    a.click();
  }
}
