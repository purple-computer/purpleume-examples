import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReceivedMessage } from '@purpleume/react';

// useMessages and useParticipants read a room; here they read what the test sets.
const room = vi.hoisted(() => ({
  messages: [] as ReceivedMessage[],
  sent: [] as { topic: string; payload: string; to?: readonly string[] }[],
  canSend: true,
  fail: false,
}));
vi.mock('@purpleume/react', () => ({
  useParticipants: () => [
    { identity: 'user-me', name: 'Me', isLocal: true },
    { identity: 'user-b', name: 'Ben', isLocal: false },
  ],
  useMessages: (topic: string) => ({
    messages: room.messages,
    canSend: room.canSend,
    state: room.canSend ? 'open' : 'connecting',
    send: async (payload: string, options?: { to?: readonly string[] }) => {
      if (room.fail) throw Object.assign(new Error('slow down'), { code: 'rate_limited' });
      room.sent.push(options?.to ? { topic, payload, to: options.to } : { topic, payload });
      return { recipients: 1 };
    },
  }),
}));

const { Chat } = await import('../src/Chat');
const { decodeChat, encodeChat, TEXT_MAX } = await import('../src/chatPayload');

afterEach(() => {
  cleanup();
  room.messages = [];
  room.sent = [];
  room.canSend = true;
  room.fail = false;
});

let id = 0;
function msg(payload: string, from?: string, isLocal = false): ReceivedMessage {
  return { id: id++, topic: 'chat', payload, sentAt: Date.now(), isLocal, from: from ? { sid: `pa_${from}`, identity: from } : undefined } as ReceivedMessage;
}

describe('chat payload', () => {
  test('round trip, length cap, bad payloads dropped', () => {
    expect(decodeChat(encodeChat('hi'))).toEqual({ text: 'hi' });
    expect(decodeChat(encodeChat('psst', true))).toEqual({ text: 'psst', private: true });
    expect(decodeChat('{"text":"x","private":"yes"}')).toEqual({ text: 'x' });
    expect(decodeChat(encodeChat('x'.repeat(TEXT_MAX + 5)))?.text).toHaveLength(TEXT_MAX);
    for (const bad of ['hi', '{}', '{"text":3}', '{"text":"  "}', 'null', JSON.stringify({ text: 'x'.repeat(TEXT_MAX + 1) })]) {
      expect(decodeChat(bad)).toBeNull();
    }
  });
});

describe('<Chat>', () => {
  test('sends on the chat topic', async () => {
    render(<Chat />);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByText('Send'));
    await waitFor(() => expect(room.sent).toEqual([{ topic: 'chat', payload: '{"text":"hello"}' }]));
  });

  test('to one person: sent with `to` (was chat.send(text, userId)) and marked private', async () => {
    render(<Chat />);
    fireEvent.change(screen.getByLabelText('To'), { target: { value: 'user-b' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'just you' } });
    fireEvent.click(screen.getByText('Send'));
    await waitFor(() => expect(room.sent).toEqual([{ topic: 'chat', payload: '{"text":"just you","private":true}', to: ['user-b'] }]));
    // Only the others are in the list.
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Everyone', 'Ben']);
  });

  test('a private line shows (private)', () => {
    room.messages = [msg('{"text":"psst","private":true}', 'user-b')];
    render(<Chat />);
    expect(screen.getByRole('listitem').textContent).toBe('Ben (private) psst');
  });

  test('names from the participants, You for your own, Notice for your server, bad payloads hidden', () => {
    room.messages = [msg('{"text":"hi"}', 'user-b'), msg('{"text":"mine"}', 'user-me', true), msg('{"text":"server says"}'), msg('<b>raw</b>', 'user-b')];
    render(<Chat />);
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(['Ben hi', 'You mine', 'Notice server says']);
  });

  test('text is shown as text, never as HTML', () => {
    room.messages = [msg(JSON.stringify({ text: '<img src=x onerror=alert(1)>' }), 'user-b')];
    const { container } = render(<Chat />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
  });

  test('disabled until messages are open; a refused send is shown', async () => {
    room.canSend = false;
    const { unmount } = render(<Chat />);
    expect((screen.getByLabelText('Message') as HTMLInputElement).disabled).toBe(true);
    unmount();
    room.canSend = true;
    room.fail = true;
    render(<Chat />);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByText('Send'));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
