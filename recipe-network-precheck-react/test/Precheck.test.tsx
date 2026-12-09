import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

// The regions and their round trips, as the test sets them. Nothing is sent.
const net = vi.hoisted(() => ({
  regions: [] as { id: string; name: string; status: string; pingUrl: string }[],
  rtt: new Map<string, number | Error>(),
  listError: undefined as Error | undefined,
}));
vi.mock('@purpleume/rtc/rtt', () => ({
  listRegions: async () => {
    if (net.listError) throw net.listError;
    return net.regions;
  },
  measureRtt: async ({ pingUrl }: { pingUrl: string }) => {
    const v = net.rtt.get(pingUrl);
    if (v instanceof Error) throw v;
    return { rttMs: v, minMs: v, jitterMs: 4, samples: [v] };
  },
}));

const { Precheck, measureRegions } = await import('../src/Precheck');

const track = { stop: vi.fn() };
beforeEach(() => {
  // jsdom has no camera, microphone or audio graph: small stand-ins.
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async (c: MediaStreamConstraints) => {
        if (c.audio && net.listError) throw Object.assign(new Error('no microphone'), { name: 'NotFoundError' });
        return { getTracks: () => [track] };
      }),
      enumerateDevices: async () => [
        { kind: 'videoinput', deviceId: 'cam-1', label: 'Front camera' },
        { kind: 'audioinput', deviceId: 'mic-1', label: 'Headset' },
      ],
    },
  });
  vi.stubGlobal(
    'AudioContext',
    class {
      createAnalyser() {
        return { fftSize: 0, getByteTimeDomainData: (b: Uint8Array) => b.fill(200), connect() {} };
      }
      createMediaStreamSource() {
        return { connect() {} };
      }
      close() {
        return Promise.resolve();
      }
    },
  );
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, set() {}, get() { return null; } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  net.regions = [];
  net.rtt.clear();
  net.listError = undefined;
});

describe('measureRegions', () => {
  test('measures each available region; one that fails keeps its error', async () => {
    net.regions = [
      { id: 'global', name: 'Global', status: 'available', pingUrl: 'https://a/ping' },
      { id: 'eu', name: 'Europe', status: 'available', pingUrl: 'https://b/ping' },
      { id: 'later', name: 'Later', status: 'planned', pingUrl: 'https://c/ping' },
    ];
    net.rtt.set('https://a/ping', 42);
    net.rtt.set('https://b/ping', new Error('timeout'));
    const results = await measureRegions();
    expect(results.map((r) => r.id)).toEqual(['global', 'eu']);
    expect(results[0]).toMatchObject({ rttMs: 42, jitterMs: 4 });
    expect(results[1].error).toContain('timeout');
  });
});

describe('Precheck', () => {
  test('shows the camera, the microphone, the device names and the round trips', async () => {
    net.regions = [{ id: 'global', name: 'Global', status: 'available', pingUrl: 'https://a/ping' }];
    net.rtt.set('https://a/ping', 35);
    const onState = vi.fn();
    render(<Precheck onState={onState} onDevices={() => {}} />);
    await screen.findByText('35 ms');
    expect(screen.getByText('Network good')).toBeTruthy();
    expect(screen.getByText('Camera ok')).toBeTruthy();
    expect(screen.getByText('Microphone ok')).toBeTruthy();
    expect(screen.getByText('Sound picked up.')).toBeTruthy();
    await screen.findByText('Front camera');
    await waitFor(() => expect(onState).toHaveBeenLastCalledWith({ camera: 'ok', microphone: 'ok', heard: true, network: 'good' }));
  });

  test('a network that cannot reach purpleUMe and a missing microphone are reported', async () => {
    net.listError = new Error('connection_failed');
    render(<Precheck onState={() => {}} onDevices={() => {}} />);
    await screen.findByText('Network failed');
    expect(screen.getByText('Microphone failed')).toBeTruthy();
    expect(screen.getByText(/could not be reached/)).toBeTruthy();
    expect(screen.getByText(/the others will not hear you/)).toBeTruthy();
  });
});
