import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReceivedMessage } from '@purpleume/react';

const room = vi.hoisted(() => ({
  messages: [] as ReceivedMessage[],
  sent: [] as { topic: string; payload: string; options?: { to?: string[] } }[],
}));
vi.mock('@purpleume/react', () => ({
  useMessages: (topic: string) => ({
    messages: room.messages,
    canSend: true,
    state: 'open',
    send: async (payload: string, options?: { to?: string[] }) => {
      room.sent.push({ topic, payload, options });
      return { recipients: 1 };
    },
  }),
}));

const { useAppMessage, APP_MESSAGE_TOPIC } = await import('../src/useAppMessage');
const { inviteLink } = await import('../src/session');

afterEach(() => {
  cleanup();
  room.messages = [];
  room.sent = [];
});

let id = 0;
const msg = (payload: string, from?: string, isLocal = false) =>
  ({ id: id++, topic: APP_MESSAGE_TOPIC, payload, sentAt: Date.now(), isLocal, from: from ? { sid: `pa_${from}`, identity: from } : undefined }) as ReceivedMessage;

describe('useAppMessage', () => {
  test("sendAppMessage(data, '*') goes to everyone, (data, id) to one identity", async () => {
    const { result } = renderHook(() => useAppMessage());
    await act(() => result.current({ raised: true }, '*'));
    await act(() => result.current({ raised: true }));
    await act(() => result.current({ ping: 1 }, 'user-ben'));
    expect(room.sent).toEqual([
      { topic: 'app-message', payload: '{"raised":true}', options: undefined },
      { topic: 'app-message', payload: '{"raised":true}', options: undefined },
      { topic: 'app-message', payload: '{"ping":1}', options: { to: ['user-ben'] } },
    ]);
  });

  test('onAppMessage gets each message once, with fromId; not your own, not bad JSON', () => {
    const got: unknown[] = [];
    const { rerender } = renderHook(() => useAppMessage({ onAppMessage: (ev) => got.push(ev) }));
    room.messages = [msg('{"raised":true}', 'user-ben'), msg('{"raised":true}', 'user-me', true), msg('not json', 'user-ben')];
    rerender();
    room.messages = [...room.messages, msg('{"text":"from the server"}')];
    rerender();
    rerender();
    expect(got).toEqual([
      { data: { raised: true }, fromId: 'user-ben' },
      { data: { text: 'from the server' }, fromId: undefined },
    ]);
  });
});

describe('inviteLink', () => {
  test('the Daily room URL becomes a link to this page', () => {
    expect(inviteLink('team-sync', 'https://example.com')).toBe('https://example.com/?room=team-sync');
  });
});
