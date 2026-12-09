import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReceivedMessage } from '@purpleume/react';

// useMessages reads a room; here each topic gets what the test puts in it, and
// every send is recorded with its topic and options.
const room = vi.hoisted(() => ({
  messages: {} as Record<string, ReceivedMessage[]>,
  sent: [] as { topic: string; payload: string; options?: { to?: string[] } }[],
  canSend: true,
}));
vi.mock('@purpleume/react', () => ({
  useMessages: (topic: string) => ({
    messages: room.messages[topic] ?? [],
    canSend: room.canSend,
    state: 'open',
    send: async (payload: string, options?: { to?: string[] }) => {
      room.sent.push({ topic, payload, options });
      return { recipients: 1 };
    },
  }),
}));

const { useWire } = await import('../src/useWire');

afterEach(() => {
  cleanup();
  room.messages = {};
  room.sent = [];
  room.canSend = true;
});

let id = 0;
function msg(topic: string, payload: string, from?: string, over: Partial<ReceivedMessage> = {}): ReceivedMessage {
  return { id: id++, topic, payload, sentAt: Date.now(), isLocal: false, from: from ? { sid: `PA_${from}`, identity: from } : undefined, ...over } as ReceivedMessage;
}

describe('useWire', () => {
  test('chat goes to everyone on the chat topic', async () => {
    const { result } = renderHook(() => useWire('user-me'));
    await act(() => result.current.sendChat('hi all'));
    expect(room.sent).toEqual([{ topic: 'chat', payload: '{"text":"hi all"}', options: undefined }]);
  });

  test('a wave goes to one identity only', async () => {
    const { result } = renderHook(() => useWire('user-me'));
    await act(() => result.current.sendWave('user-b'));
    expect(room.sent).toEqual([{ topic: 'wave', payload: '1', options: { to: ['user-b'] } }]);
  });

  test('typing is sent once per interval, and not when the token cannot send', () => {
    const { result } = renderHook(() => useWire('user-me'));
    act(() => {
      result.current.sendTyping();
      result.current.sendTyping();
    });
    expect(room.sent.filter((s) => s.topic === 'typing')).toHaveLength(1);
    room.canSend = false;
    room.sent = [];
    const other = renderHook(() => useWire('user-me'));
    act(() => other.result.current.sendTyping());
    expect(room.sent).toHaveLength(0);
  });

  test('received lines: valid ones only, notices from your server have no sender', () => {
    room.messages.chat = [msg('chat', '{"text":"hello"}', 'user-b'), msg('chat', '<b>not json</b>', 'user-b'), msg('chat', '{"text":"from the server"}')];
    const { result } = renderHook(() => useWire('user-me'));
    expect(result.current.lines.map((l) => [l.from, l.text])).toEqual([
      ['user-b', 'hello'],
      [undefined, 'from the server'],
    ]);
  });

  test('who is typing and who waved', () => {
    room.messages.typing = [msg('typing', '1', 'user-b'), msg('typing', '1', 'user-me')];
    room.messages.wave = [msg('wave', '1', 'user-c'), msg('wave', '1', 'user-me', { isLocal: true })];
    const { result } = renderHook(() => useWire('user-me'));
    expect(result.current.typingIdentities).toEqual(['user-b']);
    expect(result.current.lastWave?.from).toBe('user-c');
  });
});
