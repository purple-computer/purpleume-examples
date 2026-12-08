// One tile per video: a participant's camera, or a screen they share. The Map
// is the only record of what is on screen, so each room event touches exactly
// one tile and a participant who leaves takes all of theirs with them.
import type { Track } from '@purpleume/rtc';

export type TileKey = `${string}#camera` | `${string}#screen`;

export function keyOf(identity: string, source: 'camera' | 'screen'): TileKey {
  return `${identity}#${source}`;
}

export class Tiles {
  readonly #grid: HTMLElement;
  readonly #tiles = new Map<TileKey, HTMLElement>();
  // The track shown in each tile, to detach it when the tile changes or goes.
  readonly #tracks = new Map<TileKey, Track>();

  constructor(grid: HTMLElement) {
    this.#grid = grid;
  }

  get size(): number {
    return this.#tiles.size;
  }

  /** The tile for this key, made with a name label when it is new. */
  add(key: TileKey, label: string): HTMLElement {
    let tile = this.#tiles.get(key);
    if (!tile) {
      tile = document.createElement('div');
      tile.className = 'tile';
      tile.dataset.key = key;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = label;
      tile.append(name);
      this.#grid.append(tile);
      this.#tiles.set(key, tile);
    }
    return tile;
  }

  /** Renders a video track in the tile, in place of the one shown before. */
  show(key: TileKey, label: string, track: Track): void {
    const tile = this.add(key, label);
    this.#detach(key);
    tile.prepend(track.attach(document.createElement('video')));
    this.#tracks.set(key, track);
  }

  /** Marks the tile's microphone as muted or not. */
  setMuted(key: TileKey, muted: boolean): void {
    this.#tiles.get(key)?.classList.toggle('muted', muted);
  }

  remove(key: TileKey): void {
    this.#detach(key);
    this.#tiles.get(key)?.remove();
    this.#tiles.delete(key);
  }

  /** Every tile of one participant: on participantLeft. */
  removeParticipant(identity: string): void {
    for (const key of [...this.#tiles.keys()]) if (key.startsWith(`${identity}#`)) this.remove(key);
  }

  /** Stops rendering the tile's track and drops its video element. */
  #detach(key: TileKey): void {
    const video = this.#tiles.get(key)?.querySelector('video');
    if (video) {
      this.#tracks.get(key)?.detach(video);
      video.remove();
    }
    this.#tracks.delete(key);
  }

  clear(): void {
    for (const key of [...this.#tiles.keys()]) this.remove(key);
  }
}
