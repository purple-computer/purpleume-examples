import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const room = vi.hoisted(() => ({ participants: [] as unknown[], screens: [] as unknown[] }));
vi.mock('@purpleume/react', () => ({
  useParticipants: () => room.participants,
  useTracks: () => room.screens,
  // A plain <video> stands in for the SDK's component.
  VideoTrack: ({ track }: { track: { sid: string } }) => <video data-sid={track.sid} />,
}));

const { Grid, showsVideo } = await import('../src/Grid');

function camera(subscribed: boolean, over: Record<string, unknown> = {}) {
  const publication = { subscribe: vi.fn(async () => {}), unsubscribe: vi.fn(async () => {}) };
  return { sid: `TR_${Math.random()}`, muted: false, paused: false, subscribed, track: subscribed ? {} : undefined, publication, ...over };
}
function person(i: number, over: Record<string, unknown> = {}) {
  return { identity: `user-${i}`, name: `Person ${i}`, isLocal: i === 0, camera: camera(true), microphone: undefined, ...over };
}

afterEach(() => {
  cleanup();
  room.participants = [];
  room.screens = [];
});

describe('Grid', () => {
  test('one tile per participant, with initials for a tile without video', () => {
    room.participants = [person(0), person(1, { camera: undefined }), person(2, { camera: camera(true, { muted: true }) })];
    const { container } = render(<Grid perPage={9} />);
    expect(container.querySelectorAll('figure.tile')).toHaveLength(3);
    expect(container.querySelectorAll('video')).toHaveLength(1);
    expect(screen.getByText('P1')).toBeTruthy();
    expect(screen.getByText('Person 0 (you)')).toBeTruthy();
  });

  test('cameras off the page are unsubscribed, and subscribed again when their page is shown', () => {
    room.participants = [0, 1, 2, 3, 4].map((i) => person(i));
    const cams = room.participants.map((p) => (p as { camera: ReturnType<typeof camera> }).camera);
    const { container } = render(<Grid perPage={2} />);
    expect(container.querySelectorAll('figure.tile')).toHaveLength(2);
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
    expect(cams[1].publication.unsubscribe).not.toHaveBeenCalled();
    for (const i of [2, 3, 4]) expect(cams[i].publication.unsubscribe).toHaveBeenCalled();

    // The SDK reports the unsubscribed cameras; then page 2 is opened.
    room.participants = room.participants.map((p, i) => (i >= 2 ? { ...(p as object), camera: { ...cams[i], subscribed: false, track: undefined } } : p));
    fireEvent.click(screen.getByText('Next'));
    expect(screen.getByText('Page 2 of 3')).toBeTruthy();
    expect(cams[2].publication.subscribe).toHaveBeenCalled();
    expect(cams[3].publication.subscribe).toHaveBeenCalled();
    expect(cams[1].publication.unsubscribe).toHaveBeenCalled();
  });

  test('your own camera is never unsubscribed', () => {
    room.participants = [0, 1, 2].map((i) => person(i));
    const own = (room.participants[0] as { camera: ReturnType<typeof camera> }).camera;
    render(<Grid perPage={1} />);
    fireEvent.click(screen.getByText('Next'));
    expect(own.publication.unsubscribe).not.toHaveBeenCalled();
  });

  test('a screen share goes above the grid', () => {
    room.participants = [person(0)];
    room.screens = [{ participant: { identity: 'user-1', name: 'Bo' }, track: { sid: 'TR_screen' } }];
    const { container } = render(<Grid perPage={9} />);
    expect(container.querySelector('figure.screen video')?.getAttribute('data-sid')).toBe('TR_screen');
    expect(screen.getByText('Bo is sharing')).toBeTruthy();
  });

  test('video is shown only while there is a picture', () => {
    expect(showsVideo(undefined)).toBe(false);
    expect(showsVideo(camera(true, { paused: true }) as never)).toBe(false);
    expect(showsVideo(camera(false) as never)).toBe(false);
    expect(showsVideo(camera(true) as never)).toBe(true);
  });
});
