import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

// A fake Room: listeners by event name, participants in a Map, and a local
// participant whose publish calls succeed.
const fake = vi.hoisted(() => {
  class FakeRoom {
    name = 'support-call';
    state = 'connected';
    listeners = new Map<string, Set<(e: unknown) => void>>();
    remoteParticipants = new Map<string, unknown>();
    localParticipant = {
      identity: 'user-me',
      isLocal: true,
      publishCamera: vi.fn(async () => ({})),
      publishMicrophone: vi.fn(async () => ({})),
      getPublication: () => undefined,
    };
    disconnect = vi.fn(async () => {
      this.emit('disconnected', { reason: 'left' });
    });
    on(name: string, fn: (e: unknown) => void) {
      if (!this.listeners.has(name)) this.listeners.set(name, new Set());
      this.listeners.get(name)!.add(fn);
      return this;
    }
    off(name: string, fn: (e: unknown) => void) {
      this.listeners.get(name)?.delete(fn);
      return this;
    }
    emit(name: string, e: unknown) {
      for (const fn of this.listeners.get(name) ?? []) fn(e);
    }
  }
  return { FakeRoom, rooms: [] as FakeRoom[], tokens: [] as string[] };
});
vi.mock('@purpleume/rtc', () => ({
  Room: {
    connect: vi.fn(async (token: string, options: { getToken: () => Promise<string> }) => {
      fake.tokens.push(token);
      expect(typeof options.getToken).toBe('function');
      const r = new fake.FakeRoom();
      fake.rooms.push(r);
      return r;
    }),
  },
  PurpleumeError: class extends Error {},
}));

const { useCall } = await import('../src/useCall');

afterEach(() => {
  cleanup();
  fake.rooms = [];
  fake.tokens = [];
});

const session = () => ({ room: 'support-call', name: 'Me', firstToken: 'first-token' });

describe('useCall', () => {
  test('connects once with the first token and getToken, then publishes camera and microphone', async () => {
    const s = session();
    const { result } = renderHook(() => useCall(s));
    await waitFor(() => expect(result.current.state).toBe('connected'));
    expect(fake.tokens).toEqual(['first-token']);
    expect(fake.rooms[0].localParticipant.publishCamera).toHaveBeenCalledWith({ width: 1280, height: 720 });
    expect(fake.rooms[0].localParticipant.publishMicrophone).toHaveBeenCalled();
  });

  test('participantJoined, participantLeft, the track events and trackMuted replace the ACS collection events', async () => {
    const s = session();
    const { result } = renderHook(() => useCall(s));
    await waitFor(() => expect(result.current.room).not.toBeNull());
    const r = fake.rooms[0];
    const ben = { identity: 'user-ben', name: 'Ben' };
    act(() => {
      r.remoteParticipants.set('user-ben', ben);
      r.emit('participantJoined', { participant: ben });
    });
    expect(result.current.participants).toEqual([ben]);
    act(() => {
      r.emit('trackSubscribed', { participant: ben, track: { kind: 'video' } });
      r.emit('trackMuted', { participant: ben, muted: true });
      r.emit('trackUnsubscribed', { participant: ben, track: { kind: 'video' } });
      r.remoteParticipants.delete('user-ben');
      r.emit('participantLeft', { participant: ben, reason: 'kicked' });
    });
    expect(result.current.participants).toEqual([]);
    expect(result.current.log.map((l) => [l.was, l.now, l.text])).toEqual([
      ['remoteParticipantsUpdated', 'participantJoined', 'Ben joined'],
      ['isAvailableChanged', 'trackSubscribed', 'Ben: video on'],
      ['isMutedChanged', 'trackMuted', 'Ben muted'],
      ['isAvailableChanged', 'trackUnsubscribed', 'Ben: video off'],
      ['remoteParticipantsUpdated', 'participantLeft', 'Ben left (kicked)'],
    ]);
  });

  test('reconnecting, reconnected, and the reason of the end', async () => {
    const s = session();
    const { result } = renderHook(() => useCall(s));
    await waitFor(() => expect(result.current.room).not.toBeNull());
    const r = fake.rooms[0];
    act(() => r.emit('reconnecting', { attempt: 1 }));
    expect(result.current.state).toBe('reconnecting');
    act(() => r.emit('reconnected', { resumed: true }));
    expect(result.current.state).toBe('connected');
    act(() => r.emit('disconnected', { reason: 'room_closed' }));
    expect(result.current.state).toBe('disconnected');
    expect(result.current.disconnectReason).toBe('room_closed');
  });

  test('a quick unmount and mount (StrictMode) keeps one connection; a real unmount leaves', async () => {
    const s = session();
    const first = renderHook(() => useCall(s));
    first.unmount();
    const second = renderHook(() => useCall(s));
    await waitFor(() => expect(second.result.current.state).toBe('connected'));
    await new Promise((r) => setTimeout(r, 10));
    expect(fake.rooms).toHaveLength(1);
    expect(fake.rooms[0].disconnect).not.toHaveBeenCalled();
    second.unmount();
    await waitFor(() => expect(fake.rooms[0].disconnect).toHaveBeenCalledTimes(1));
  });
});
