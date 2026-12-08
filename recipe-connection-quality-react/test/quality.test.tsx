import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ParticipantState } from '@purpleume/react';

// The hooks read a room; here they return what each test sets. useRoomEvent
// subscribes to a small emitter, so a test can fire SDK events.
const room = vi.hoisted(() => ({
  me: undefined as Partial<ParticipantState> | undefined,
  participants: [] as Partial<ParticipantState>[],
  stats: undefined as Record<string, unknown> | undefined,
  camera: {} as Record<string, unknown>,
  sdkRoom: undefined as unknown,
  listeners: new Map<string, Set<(e: unknown) => void>>(),
}));
function fire(name: string, event: unknown) {
  act(() => {
    for (const fn of room.listeners.get(name) ?? []) fn(event);
  });
}
vi.mock('@purpleume/react', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    useRoom: () => ({ room: room.sdkRoom }),
    useLocalParticipant: () => room.me,
    useParticipants: () => room.participants,
    useRoomStats: () => room.stats,
    useCamera: () => room.camera,
    useRoomEvent: (name: string, fn: (e: unknown) => void) => {
      const latest = useRef(fn);
      latest.current = fn;
      useEffect(() => {
        const h = (e: unknown) => latest.current(e);
        if (!room.listeners.has(name)) room.listeners.set(name, new Set());
        room.listeners.get(name)!.add(h);
        return () => void room.listeners.get(name)!.delete(h);
      }, [name]);
    },
  };
});

const { badgeText, logReducer, LOG_KEEP, parseReport, reportsReducer, useLasting, HEARTBEAT_MS, QUALITY_TOPIC } = await import('../src/quality');
const { QualityProvider, useReportedQuality } = await import('../src/QualityProvider');
const { PoorLinkToast, TOAST_AFTER_MS } = await import('../src/PoorLinkToast');
const { ConnectionPanel } = await import('../src/ConnectionPanel');

let sendMessage: ReturnType<typeof vi.fn>;
beforeEach(() => {
  room.camera = { enabled: true, stop: vi.fn(async () => {}) };
  sendMessage = vi.fn(async () => ({ recipients: 1 }));
  room.sdkRoom = { messagesState: 'open', sendMessage };
  room.me = { identity: 'user-a', connectionQuality: 'excellent', isLocal: true };
  room.participants = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('quality helpers', () => {
  test('tiles get a badge only for poor and lost', () => {
    expect(badgeText('excellent')).toBeNull();
    expect(badgeText('good')).toBeNull();
    expect(badgeText(undefined)).toBeNull();
    expect(badgeText('poor')).toBe('Poor connection');
    expect(badgeText('lost')).toBe('Connection lost');
  });

  test('a report is read only when it holds a known quality', () => {
    expect(parseReport('{"quality":"poor"}')).toBe('poor');
    expect(parseReport('{"quality":"terrible"}')).toBeNull();
    expect(parseReport('not json')).toBeNull();
  });

  test('the same report again keeps the same state; leaving removes it', () => {
    const one = reportsReducer({}, { type: 'report', identity: 'user-b', quality: 'good' });
    expect(reportsReducer(one, { type: 'report', identity: 'user-b', quality: 'good' })).toBe(one);
    expect(reportsReducer(one, { type: 'report', identity: 'user-b', quality: 'poor' })).toEqual({ 'user-b': 'poor' });
    expect(reportsReducer(one, { type: 'left', identity: 'user-b' })).toEqual({});
  });

  test('the log keeps the newest entries', () => {
    let log: ReturnType<typeof logReducer> = [];
    for (let i = 0; i < LOG_KEEP + 5; i++) log = logReducer(log, { at: i, text: String(i) });
    expect(log).toHaveLength(LOG_KEEP);
    expect(log[0].text).toBe('5');
  });

  test('useLasting turns true only after the time, and false at once', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ bad }) => useLasting(bad, 1000), { initialProps: { bad: true } });
    expect(result.current).toBe(false);
    act(() => void vi.advanceTimersByTime(999));
    expect(result.current).toBe(false);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current).toBe(true);
    rerender({ bad: false });
    expect(result.current).toBe(false);
  });
});

function Show({ identity }: { identity: string }) {
  return <p data-testid={identity}>{useReportedQuality(identity) ?? 'none'}</p>;
}

describe('QualityProvider', () => {
  test('tells everyone its own quality, again on every heartbeat, and a newcomer directly', () => {
    vi.useFakeTimers();
    render(<QualityProvider>{null}</QualityProvider>);
    expect(sendMessage).toHaveBeenLastCalledWith('{"quality":"excellent"}', { topic: QUALITY_TOPIC });
    act(() => void vi.advanceTimersByTime(HEARTBEAT_MS));
    expect(sendMessage).toHaveBeenCalledTimes(2);
    fire('participantJoined', { participant: { identity: 'user-c' } });
    expect(sendMessage).toHaveBeenLastCalledWith('{"quality":"excellent"}', { topic: QUALITY_TOPIC, to: 'user-c' });
  });

  test('sends nothing while messages are not open', () => {
    room.sdkRoom = { messagesState: 'connecting', sendMessage };
    render(<QualityProvider>{null}</QualityProvider>);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test("keeps each page's report under the identity the server put in from", () => {
    render(
      <QualityProvider>
        <Show identity="user-b" />
      </QualityProvider>,
    );
    fire('message', { topic: QUALITY_TOPIC, payload: '{"quality":"poor"}', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 0 });
    expect(screen.getByTestId('user-b').textContent).toBe('poor');
    // Not from a participant, another topic, or not a report: ignored.
    fire('message', { topic: QUALITY_TOPIC, payload: '{"quality":"lost"}', sentAt: 0 });
    fire('message', { topic: 'chat', payload: '{"quality":"lost"}', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 0 });
    fire('message', { topic: QUALITY_TOPIC, payload: 'lost', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 0 });
    expect(screen.getByTestId('user-b').textContent).toBe('poor');
    fire('participantLeft', { participant: { identity: 'user-b' } });
    expect(screen.getByTestId('user-b').textContent).toBe('none');
  });
});

describe('PoorLinkToast', () => {
  test('shows after ten seconds of a poor connection, and turns the camera off', () => {
    vi.useFakeTimers();
    room.me = { identity: 'user-a', connectionQuality: 'poor' };
    render(<PoorLinkToast />);
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => void vi.advanceTimersByTime(TOAST_AFTER_MS));
    expect(screen.getByRole('alert').textContent).toContain('Your connection is poor');
    fireEvent.click(screen.getByText('Turn camera off'));
    expect(room.camera.stop).toHaveBeenCalled();
  });

  test('a short dip shows nothing', () => {
    vi.useFakeTimers();
    room.me = { identity: 'user-a', connectionQuality: 'poor' };
    const { rerender } = render(<PoorLinkToast />);
    act(() => void vi.advanceTimersByTime(5000));
    room.me = { identity: 'user-a', connectionQuality: 'good' };
    rerender(<PoorLinkToast />);
    act(() => void vi.advanceTimersByTime(TOAST_AFTER_MS));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('Dismiss hides it until the next time the link turns poor', () => {
    vi.useFakeTimers();
    room.me = { identity: 'user-a', connectionQuality: 'lost' };
    const { rerender } = render(<PoorLinkToast />);
    act(() => void vi.advanceTimersByTime(TOAST_AFTER_MS));
    expect(screen.getByRole('alert').textContent).toContain('lost');
    fireEvent.click(screen.getByText('Dismiss'));
    expect(screen.queryByRole('alert')).toBeNull();

    room.me = { identity: 'user-a', connectionQuality: 'good' };
    rerender(<PoorLinkToast />);
    room.me = { identity: 'user-a', connectionQuality: 'poor' };
    rerender(<PoorLinkToast />);
    act(() => void vi.advanceTimersByTime(TOAST_AFTER_MS));
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('ConnectionPanel', () => {
  const rows = (c: HTMLElement) => [...c.querySelectorAll('.people li')].map((li) => [li.getAttribute('data-quality'), li.textContent?.trim()]);

  test('your own quality from the SDK, the others from their reports, and your numbers', () => {
    room.participants = [
      { identity: 'user-a', name: 'Ana', isLocal: true, connectionQuality: 'excellent' },
      { identity: 'user-b', name: 'Bo', isLocal: false, connectionQuality: 'good' },
    ];
    room.stats = { rttMs: 42.4, packetLoss: 0.031, bitrateUp: 1_500_000, bitrateDown: 900_000, connectionType: 'udp', timestamp: 0 };
    const { container } = render(
      <QualityProvider>
        <ConnectionPanel />
      </QualityProvider>,
    );
    expect(rows(container)).toEqual([
      ['excellent', 'You: excellent'],
      ['unknown', 'Bo: no report yet'],
    ]);
    fire('message', { topic: QUALITY_TOPIC, payload: '{"quality":"poor"}', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 0 });
    expect(rows(container)[1]).toEqual(['poor', 'Bo: poor']);
    expect(container.querySelector('[data-stat=rtt]')?.textContent).toBe('42 ms');
    expect(container.querySelector('[data-stat=loss]')?.textContent).toBe('3 %');
    expect(screen.getByText('1500 kbit/s')).toBeTruthy();
    expect(screen.getByText('udp')).toBeTruthy();
  });

  test('writes quality changes, reconnects and departures to the log', () => {
    room.participants = [{ identity: 'user-b', name: 'Bo', isLocal: false, connectionQuality: 'good' }];
    room.stats = undefined;
    const { container } = render(
      <QualityProvider>
        <ConnectionPanel />
      </QualityProvider>,
    );
    fire('connectionQuality', { participant: { identity: 'user-a' }, quality: 'poor' });
    fire('message', { topic: QUALITY_TOPIC, payload: '{"quality":"poor"}', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 0 });
    fire('reconnecting', { attempt: 1, delayMs: 0 });
    fire('reconnected', { resumed: true });
    fire('participantLeft', { participant: { identity: 'user-b', name: 'Bo' }, reason: 'timeout' });
    const lines = [...container.querySelectorAll('.log li')].map((li) => li.textContent?.slice((li.querySelector('time')?.textContent ?? '').length + 1));
    expect(lines).toEqual(['You: poor', 'Bo: poor', 'You: reconnecting (attempt 1)', 'You: back', 'Bo left (timeout)']);
  });
});
