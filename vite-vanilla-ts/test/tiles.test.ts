// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';

import type { Track } from '@purpleume/rtc';

import { Tiles, keyOf } from '../src/tiles.ts';

// A stand-in for the SDK's Track: attach renders into the element it is given.
function fakeTrack() {
  return { attach: vi.fn((el: HTMLMediaElement) => el), detach: vi.fn(() => []) } as unknown as Track & { attach: ReturnType<typeof vi.fn>; detach: ReturnType<typeof vi.fn> };
}

test('each participant has a tile per video, and leaving removes all of them', () => {
  const grid = document.createElement('div');
  const tiles = new Tiles(grid);
  tiles.show(keyOf('guest-a', 'camera'), 'Ana', fakeTrack());
  tiles.show(keyOf('guest-a', 'screen'), 'Ana (screen)', fakeTrack());
  tiles.show(keyOf('guest-b', 'camera'), 'Ben', fakeTrack());
  expect(grid.querySelectorAll('.tile')).toHaveLength(3);

  tiles.removeParticipant('guest-a');
  expect(grid.querySelectorAll('.tile')).toHaveLength(1);
  expect(grid.querySelector('.name')?.textContent).toBe('Ben');
});

test('a new track in a tile detaches the old one, and removing the tile detaches it too', () => {
  const tiles = new Tiles(document.createElement('div'));
  const key = keyOf('guest-a', 'camera');
  const first = fakeTrack();
  const second = fakeTrack();
  tiles.show(key, 'Ana', first);
  const firstVideo = first.attach.mock.calls[0]?.[0] as HTMLVideoElement;
  tiles.show(key, 'Ana', second);
  expect(first.detach).toHaveBeenCalledWith(firstVideo);
  expect(firstVideo.isConnected).toBe(false);

  tiles.remove(key);
  expect(second.detach).toHaveBeenCalledTimes(1);
  expect(tiles.size).toBe(0);
});

test('the muted mark follows the microphone', () => {
  const grid = document.createElement('div');
  const tiles = new Tiles(grid);
  const key = keyOf('guest-a', 'camera');
  tiles.add(key, 'Ana');
  tiles.setMuted(key, true);
  expect(grid.querySelector('.tile')?.classList.contains('muted')).toBe(true);
  tiles.setMuted(key, false);
  expect(grid.querySelector('.tile')?.classList.contains('muted')).toBe(false);
});
