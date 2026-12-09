import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

const room = vi.hoisted(() => ({ listeners: new Map<string, Set<(e: unknown) => void>>() }));
function fire(name: string, event: unknown) {
  act(() => {
    for (const fn of room.listeners.get(name) ?? []) fn(event);
  });
}
vi.mock('@purpleume/react', async () => {
  const { useEffect, useRef } = await import('react');
  return {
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

const c = await import('../src/connection');
const { ConnectionBanner } = await import('../src/ConnectionBanner');
const { tokenSource } = await import('../src/session');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('words', () => {
  test('a line per attempt, and resumed or not', () => {
    expect(c.bannerText({ kind: 'reconnecting', attempt: 2, delayMs: 480 })).toBe('Connection lost. Reconnecting, attempt 2 (after 480 ms)...');
    expect(c.bannerText({ kind: 'reconnecting', attempt: 5, delayMs: 4200 })).toMatch(/after 4.2 s/);
    expect(c.bannerText({ kind: 'back', resumed: true })).toMatch(/where it was/);
    expect(c.bannerText({ kind: 'back', resumed: false })).toMatch(/new session/);
    expect(c.bannerText({ kind: 'none' })).toBeNull();
  });

  test('Rejoin only where joining again can work', () => {
    expect(c.endScreen('reconnect_failed')).toMatchObject({ rejoin: true, networkTest: true });
    expect(c.endScreen('client_initiated').rejoin).toBe(true);
    for (const r of ['kicked', 'room_closed', 'replaced', 'forbidden']) expect(c.endScreen(r).rejoin).toBe(false);
    expect(c.endScreen('something_new')).toMatchObject({ title: 'The call ended', rejoin: true });
  });

  test('the log keeps the newest LOG_KEEP lines first', () => {
    let log: ReturnType<typeof c.addLine> = [];
    for (let i = 0; i < c.LOG_KEEP + 5; i++) log = c.addLine(log, `line ${i}`, i);
    expect(log).toHaveLength(c.LOG_KEEP);
    expect(log[0].text).toBe(`line ${c.LOG_KEEP + 4}`);
  });
});

describe('ConnectionBanner', () => {
  beforeEach(() => room.listeners.clear());

  test('shows each attempt, then back online, which goes away', () => {
    vi.useFakeTimers();
    const onLog = vi.fn();
    render(<ConnectionBanner onLog={onLog} />);
    fire('reconnecting', { attempt: 1, delayMs: 300 });
    expect(screen.getByRole('status').textContent).toMatch(/attempt 1/);
    fire('reconnecting', { attempt: 2, delayMs: 650 });
    expect(screen.getByRole('status').textContent).toMatch(/attempt 2 \(after 650 ms\)/);
    fire('reconnected', { resumed: true });
    expect(screen.getByRole('status').textContent).toMatch(/Back online/);
    expect(onLog).toHaveBeenLastCalledWith('reconnected: session resumed');
    act(() => void vi.advanceTimersByTime(c.BACK_MS + 10));
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('says when the device is offline', () => {
    render(<ConnectionBanner onLog={() => {}} />);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(screen.getByText(/This device is offline/)).toBeTruthy();
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.queryByText(/This device is offline/)).toBeNull();
  });
});

describe('tokenSource', () => {
  test('the first token once, then a fresh one for the same seat', async () => {
    const fetchMock = vi.fn(async () => Response.json({ token: 'fresh' }));
    vi.stubGlobal('fetch', fetchMock);
    const onFresh = vi.fn();
    const get = tokenSource({ room: 'standup', name: 'Ana', identity: 'user-a', seat: 'user-a.mac', firstToken: 'first' }, onFresh);
    expect(await get()).toBe('first');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await get()).toBe('fresh');
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ room: 'standup', name: 'Ana', seat: 'user-a.mac' });
    expect(onFresh).toHaveBeenCalledTimes(1);
  });
});
