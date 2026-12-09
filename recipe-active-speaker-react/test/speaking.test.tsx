import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ParticipantState } from '@purpleume/react';

// The hooks read a room; here they return what each test sets. useRoomEvent
// subscribes to a small emitter, so a test can fire SDK events.
const room = vi.hoisted(() => ({
  me: undefined as Partial<ParticipantState> | undefined,
  participants: [] as Partial<ParticipantState>[],
  sdkRoom: undefined as unknown,
  speaking: { speaking: false, heard: false },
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
    useMicrophone: () => ({ track: undefined, muted: false }),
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
// The level meter needs Web Audio; the tests set its answer.
vi.mock('../src/useSpeaking', () => ({ useSpeaking: () => room.speaking }));

const s = await import('../src/speaking');
const { SpeakersProvider, useSpeakers } = await import('../src/SpeakersProvider');

describe('detector', () => {
  test('turns on after START_MS of voice and off after STOP_MS of quiet; short blips do nothing', () => {
    const d = s.createDetector(0.02, 150, 600);
    expect(d.update(0.1, 0)).toBe(false);
    expect(d.update(0.1, 100)).toBe(false);
    expect(d.update(0.1, 160)).toBe(true);
    expect(d.update(0.0, 200)).toBe(true);
    expect(d.update(0.1, 300)).toBe(true); // a breath resets the countdown
    expect(d.update(0.0, 400)).toBe(true);
    expect(d.update(0.0, 1000)).toBe(false);
    const e = s.createDetector(0.02, 150, 600);
    e.update(0.5, 0);
    e.update(0.0, 50);
    expect(e.update(0.5, 160)).toBe(false);
  });

  test('rms and the message format', () => {
    expect(s.rms([0.5, -0.5])).toBeCloseTo(0.5);
    expect(s.rms([])).toBe(0);
    expect(s.parseSpeaking(s.speakingPayload(true))).toBe(true);
    expect(s.parseSpeaking('{"speaking":"yes"}')).toBeNull();
    expect(s.parseSpeaking('nope')).toBeNull();
  });
});

describe('state', () => {
  test('the same flag keeps the same state; gone clears it', () => {
    const one = s.speakersReducer(s.EMPTY, { type: 'speaking', identity: 'b', speaking: true, at: 10 });
    expect(s.speakersReducer(one, { type: 'speaking', identity: 'b', speaking: true, at: 20 })).toBe(one);
    expect(one.now.has('b')).toBe(true);
    const off = s.speakersReducer(one, { type: 'gone', identity: 'b' });
    expect(off.now.has('b')).toBe(false);
    expect(s.speakersReducer(off, { type: 'gone', identity: 'b' })).toBe(off);
  });

  test('people by most recent speech, speakers first', () => {
    const st = { now: new Set(['c']), last: { a: 100, b: 300, c: 50 } };
    expect(s.byRecentSpeech([{ identity: 'a' }, { identity: 'b' }, { identity: 'c' }, { identity: 'd' }], st).map((p) => p.identity)).toEqual(['c', 'b', 'a', 'd']);
  });

  test('the main speaker is held for HOLD_MS after going quiet', () => {
    const present = new Set(['a', 'b']);
    const aQuietBTalks = { now: new Set(['b']), last: { a: 1000, b: 1500 } };
    expect(s.mainSpeaker('a', aQuietBTalks, present, 2000, 2000)).toBe('a');
    expect(s.mainSpeaker('a', aQuietBTalks, present, 3100, 2000)).toBe('b');
    expect(s.mainSpeaker('a', { now: new Set(), last: { a: 0 } }, present, 9000, 2000)).toBe('a');
    expect(s.mainSpeaker('x', aQuietBTalks, present, 2000, 2000)).toBe('b');
    expect(s.mainSpeaker(undefined, s.EMPTY, present, 0)).toBeUndefined();
  });
});

describe('SpeakersProvider', () => {
  let sendMessage: ReturnType<typeof vi.fn>;
  function Show() {
    const sp = useSpeakers();
    return <p data-testid="now">{[...sp.now].sort().join(',')}</p>;
  }
  beforeEach(() => {
    room.listeners.clear();
    sendMessage = vi.fn(async () => ({ recipients: 1 }));
    room.sdkRoom = { messagesState: 'open', sendMessage };
    room.me = { identity: 'user-a', isLocal: true };
    room.participants = [room.me, { identity: 'user-b', isLocal: false, microphone: { muted: false } as never }];
    room.speaking = { speaking: false, heard: false };
  });
  afterEach(cleanup);

  test('sends a change of your own flag, not every render', () => {
    const view = render(<SpeakersProvider><Show /></SpeakersProvider>);
    sendMessage.mockClear();
    room.speaking = { speaking: true, heard: true };
    view.rerender(<SpeakersProvider><Show /></SpeakersProvider>);
    view.rerender(<SpeakersProvider><Show /></SpeakersProvider>);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith('{"speaking":true}', { topic: 'speaking' });
    expect(screen.getByTestId('now').textContent).toBe('user-a');
    // A newcomer is told directly while you speak.
    fire('participantJoined', { participant: { identity: 'user-c' } });
    expect(sendMessage).toHaveBeenLastCalledWith('{"speaking":true}', { topic: 'speaking', to: 'user-c' });
  });

  test('keeps what the others report; leaving and muting clear it', () => {
    const view = render(<SpeakersProvider><Show /></SpeakersProvider>);
    fire('message', { topic: 'speaking', payload: '{"speaking":true}', from: { sid: 'p', identity: 'user-b' }, sentAt: 1 });
    expect(screen.getByTestId('now').textContent).toBe('user-b');
    // From the REST API (no `from`) or another topic: ignored.
    fire('message', { topic: 'speaking', payload: '{"speaking":true}', sentAt: 2 });
    fire('message', { topic: 'chat', payload: '{"speaking":true}', from: { sid: 'q', identity: 'user-x' }, sentAt: 2 });
    expect(screen.getByTestId('now').textContent).toBe('user-b');
    room.participants = [room.me!, { identity: 'user-b', isLocal: false, microphone: { muted: true } as never }];
    view.rerender(<SpeakersProvider><Show /></SpeakersProvider>);
    expect(screen.getByTestId('now').textContent).toBe('');
    fire('message', { topic: 'speaking', payload: '{"speaking":false}', from: { sid: 'p', identity: 'user-b' }, sentAt: 3 });
    fire('message', { topic: 'speaking', payload: '{"speaking":true}', from: { sid: 'p', identity: 'user-b' }, sentAt: 4 });
    fire('participantLeft', { participant: { identity: 'user-b' } });
    expect(screen.getByTestId('now').textContent).toBe('');
  });
});
