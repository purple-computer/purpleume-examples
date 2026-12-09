import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ParticipantState } from '@purpleume/react';

vi.mock('@purpleume/react', async () => {
  const { forwardRef } = await import('react');
  return {
    // A plain <video> that keeps the event handlers, so a test can fire resize.
    VideoTrack: forwardRef(function VideoTrack({ track: _t, ...rest }: Record<string, unknown>, ref) {
      return <video ref={ref as never} data-testid="video" {...rest} />;
    }),
  };
});

const { capLayer, heightName, layersText, receivedRid, sizeText } = await import('../src/quality');
const { RemoteTile } = await import('../src/RemoteTile');

const LAYERS = [
  { rid: 'q', width: 320, height: 180 },
  { rid: 'h', width: 640, height: 360 },
  { rid: 'f', width: 1280, height: 720 },
] as const;

function participant(extra: Record<string, unknown> = {}) {
  const publication = { quality: 'auto', layers: LAYERS, setQuality: vi.fn() };
  const camera = { sid: 'tr_1', muted: false, paused: false, publication, ...extra };
  return { p: { identity: 'user-b', name: 'Ben', isLocal: false, camera } as unknown as ParticipantState, publication };
}

afterEach(cleanup);

describe('helpers', () => {
  test('sizes and names', () => {
    expect(sizeText(1280, 720)).toBe('1280x720');
    expect(sizeText(0, 0)).toBe('-');
    expect(heightName(360)).toBe('360p');
    expect(heightName(0)).toBe('no video');
  });

  test('what the publisher sends', () => {
    expect(layersText(LAYERS)).toBe('3 layers: q 320x180, h 640x360, f 1280x720');
    expect(layersText(undefined)).toBe('one encoding (no simulcast)');
    expect(layersText([{ rid: 'h' }, { rid: 'f' }])).toBe('2 layers: h ?, f ?');
  });

  test('the cap of each quality, with three and with two layers', () => {
    expect(capLayer('low', LAYERS)?.rid).toBe('q');
    expect(capLayer('medium', LAYERS)?.rid).toBe('h');
    expect(capLayer('high', LAYERS)?.rid).toBe('f');
    expect(capLayer('auto', LAYERS)?.rid).toBe('f');
    expect(capLayer('low', [{ rid: 'h' }, { rid: 'f' }])?.rid).toBe('h');
    expect(capLayer('low', undefined)).toBeUndefined();
  });

  test('the received layer is the nearest height', () => {
    expect(receivedRid(180, LAYERS)).toBe('q');
    expect(receivedRid(352, LAYERS)).toBe('h');
    expect(receivedRid(720, LAYERS)).toBe('f');
    expect(receivedRid(0, LAYERS)).toBeUndefined();
  });
});

describe('RemoteTile', () => {
  test('the menu calls setQuality on this publication only', () => {
    const { p, publication } = participant();
    render(<RemoteTile participant={p} />);
    fireEvent.change(screen.getByLabelText('Quality'), { target: { value: 'low' } });
    expect(publication.setQuality).toHaveBeenCalledWith('low');
    expect(screen.getByText(/cap: layer q/)).toBeTruthy();
  });

  test('shows the frame size that arrives', () => {
    const { p } = participant();
    render(<RemoteTile participant={p} />);
    const video = screen.getByTestId('video') as HTMLVideoElement;
    Object.defineProperty(video, 'videoWidth', { value: 640 });
    Object.defineProperty(video, 'videoHeight', { value: 360 });
    fireEvent(video, new Event('resize'));
    expect(screen.getByText(/receiving 640x360 \(360p, layer h\)/)).toBeTruthy();
  });

  test('a paused track says why', () => {
    const { p } = participant({ paused: true });
    render(<RemoteTile participant={p} />);
    expect(screen.getByText(/Paused: the connection cannot carry this video/)).toBeTruthy();
  });
});
