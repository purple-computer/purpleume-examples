import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ParticipantState, TrackState } from '@purpleume/react';
import type { ModerationEvent, ModerationStatusEvent, TrackModerationStatusEvent } from '@purpleume/rtc';

// useRoomEvent subscribes to a small emitter, so a test can fire SDK events
// in the shapes of @purpleume/rtc. VideoTrack is a plain <video>.
const listeners = vi.hoisted(() => new Map<string, Set<(e: unknown) => void>>());
function fire(name: string, event: unknown) {
  act(() => {
    for (const fn of listeners.get(name) ?? []) fn(event);
  });
}
vi.mock('@purpleume/react', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    VideoTrack: () => <video data-testid="video" />,
    useRoomEvent: (name: string, fn: (e: unknown) => void) => {
      const latest = useRef(fn);
      latest.current = fn;
      useEffect(() => {
        const h = (e: unknown) => latest.current(e);
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name)!.add(h);
        return () => void listeners.get(name)!.delete(h);
      }, [name]);
    },
  };
});

const { moderationView, describeModeration, describeTrackStatus, describeRoomStatus } = await import('../src/moderation');
const { VideoTile } = await import('../src/VideoTile');
const { ModerationLog, ModerationLogProvider } = await import('../src/ModerationLog');

afterEach(cleanup);

function camera(over: Partial<TrackState>): TrackState {
  return { sid: 'TR_1', kind: 'video', source: 'camera', isLocal: false, muted: false, moderation: 'clear', flag: undefined, moderationPause: undefined, ...over } as TrackState;
}
function person(cam: TrackState | undefined, over: Partial<ParticipantState> = {}): ParticipantState {
  return { sid: 'PA_b', identity: 'user-b', name: 'Bo', isLocal: false, tracks: [], camera: cam, ...over } as ParticipantState;
}
const bo = { identity: 'user-b', name: 'Bo' };
const pub = { sid: 'TR_1', source: 'camera' };

describe('moderationView', () => {
  test('blur is a caption, block and disconnect a cover, notify a badge', () => {
    expect(moderationView(camera({ moderation: 'flagged', flag: { category: 'violence', action: 'blur' } }))).toEqual({ kind: 'caption', text: 'Blurred: violence' });
    expect(moderationView(camera({ moderation: 'flagged', flag: { category: 'sexual', action: 'block' } }))).toEqual({ kind: 'cover', text: 'Hidden by moderation: sexual' });
    expect(moderationView(camera({ moderation: 'flagged', flag: { category: 'dangerous', action: 'disconnect' } }))?.kind).toBe('cover');
    expect(moderationView(camera({ moderation: 'flagged', flag: { category: 'dangerous', action: 'notify' } }))).toEqual({ kind: 'badge', text: 'Flagged: dangerous' });
  });

  test('a flag from before you joined has no category but still covers', () => {
    expect(moderationView(camera({ moderation: 'flagged' }))).toEqual({ kind: 'cover', text: 'Hidden by moderation' });
  });

  test('clear, not analysed, paused and off', () => {
    expect(moderationView(camera({ moderation: 'clear' }))?.text).toBe('Checked');
    expect(moderationView(camera({ moderation: 'unavailable' }))?.text).toBe('Not checked by moderation right now');
    expect(moderationView(camera({ moderation: 'paused', moderationPause: { reason: 'quota' } }))?.text).toBe('Not checked by moderation (paused)');
    expect(moderationView(camera({ moderation: 'off' }))).toBeNull();
    expect(moderationView(undefined)).toBeNull();
  });
});

describe('VideoTile', () => {
  test('a blurred video keeps playing under a caption', () => {
    const { container } = render(<VideoTile participant={person(camera({ moderation: 'flagged', flag: { category: 'violence', action: 'blur' } }))} />);
    expect(screen.getByTestId('video')).toBeTruthy();
    expect(container.querySelector('.caption')?.textContent).toBe('Blurred: violence');
    expect(container.querySelector('.cover')).toBeNull();
    expect(container.querySelector('figure')?.getAttribute('data-moderation')).toBe('flagged');
  });

  test('a blocked video gets a card with the name', () => {
    const { container } = render(<VideoTile participant={person(camera({ moderation: 'flagged', flag: { category: 'sexual', action: 'block' } }))} />);
    expect(container.querySelector('.cover')?.textContent).toBe('BoHidden by moderation: sexual');
  });

  test('a checked video shows a small badge and no overlay', () => {
    const { container } = render(<VideoTile participant={person(camera({ moderation: 'clear' }))} />);
    expect(container.querySelector('.badge.clear')?.textContent).toBe('Checked');
    expect(container.querySelector('.cover, .caption')).toBeNull();
  });

  test('your own tile says (you)', () => {
    render(<VideoTile participant={person(camera({ isLocal: true, moderation: 'off' }), { isLocal: true })} />);
    expect(screen.getByText('Bo (you)')).toBeTruthy();
  });
});

describe('event lines', () => {
  test('verdicts, pauses and status changes in words', () => {
    const flagged: ModerationEvent = { participant: bo, publication: pub, state: 'flagged', category: 'violence', action: 'blur' } as unknown as ModerationEvent;
    const paused = { participant: bo, publication: pub, state: 'paused', reason: 'quota' } as unknown as ModerationEvent;
    const track = { participant: bo, publication: pub, moderation: 'unavailable', reason: 'project_concurrency', failMode: 'open' } as unknown as TrackModerationStatusEvent;
    const status = { available: false, failMode: 'closed' } as ModerationStatusEvent;
    expect(describeModeration(flagged)).toBe('Bo: camera flagged for violence (blur)');
    expect(describeModeration(paused)).toBe('Bo: moderation paused (quota)');
    expect(describeTrackStatus(track)).toBe('Bo: camera not analysed (project_concurrency, fail mode open)');
    expect(describeRoomStatus(status)).toBe('Moderation unavailable (fail mode closed)');
  });
});

describe('ModerationLog', () => {
  test('collects the events of the room, newest first, flagged ones marked', () => {
    const { container } = render(
      <ModerationLogProvider>
        <ModerationLog />
      </ModerationLogProvider>,
    );
    expect(screen.getByText(/^Nothing yet\./)).toBeTruthy();
    fire('moderation', { participant: bo, publication: pub, state: 'flagged', category: 'violence', action: 'blur', incidentId: 'inc_1' });
    fire('moderation', { participant: bo, publication: pub, state: 'clear', category: 'violence', action: 'blur' });
    fire('trackModerationStatus', { participant: bo, publication: pub, moderation: 'clear', failMode: 'open' });
    fire('moderationStatus', { available: true, failMode: 'open', processedIn: 'global' });
    const lines = [...container.querySelectorAll('.log li')].map((li) => [li.className, li.textContent?.slice((li.querySelector('time')?.textContent ?? '').length + 1)]);
    expect(lines).toEqual([
      ['', 'Moderation available (in global)'],
      ['', 'Bo: camera analysed again'],
      ['', 'Bo: camera cleared (violence)'],
      ['flagged', 'Bo: camera flagged for violence (blur)'],
    ]);
  });

  test('StrictMode does not register the listeners twice', () => {
    const { container } = render(
      <ModerationLogProvider>
        <ModerationLog />
      </ModerationLogProvider>,
      { reactStrictMode: true },
    );
    fire('moderation', { participant: bo, publication: pub, state: 'flagged', category: 'sexual', action: 'block' });
    expect(container.querySelectorAll('.log li')).toHaveLength(1);
  });
});
