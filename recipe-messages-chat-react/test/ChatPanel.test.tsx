import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReceivedMessage } from '@purpleume/react';

// useMessages and useParticipants read a room; here they return what each test sets.
const room = vi.hoisted(() => ({
  messages: [] as ReceivedMessage[],
  canSend: true,
  state: 'open',
  send: (async () => ({ recipients: 1 })) as (payload: string) => Promise<{ recipients: number }>,
  topic: undefined as string | undefined,
}));
vi.mock('@purpleume/react', () => ({
  useMessages: (topic: string) => {
    room.topic = topic;
    return { messages: room.messages, canSend: room.canSend, state: room.state, send: room.send };
  },
  useParticipants: () => [{ identity: 'user-b', name: 'Bo' }],
}));

const { ChatPanel, CHAT_TOPIC } = await import('../src/ChatPanel');

afterEach(() => {
  cleanup();
  room.messages = [];
  room.canSend = true;
  room.state = 'open';
});

let id = 0;
function line(over: Partial<ReceivedMessage>): ReceivedMessage {
  return { id: id++, payload: 'hi', topic: 'chat', sentAt: Date.UTC(2026, 0, 1, 9, 30), isLocal: false, ...over } as ReceivedMessage;
}

describe('ChatPanel', () => {
  test('reads the chat topic and shows who wrote each line', () => {
    room.messages = [line({ payload: 'hello', from: { sid: 'PA_b', identity: 'user-b' } }), line({ payload: 'hey', isLocal: true, from: { sid: 'PA_a', identity: 'user-a' } })];
    render(<ChatPanel />);
    expect(room.topic).toBe(CHAT_TOPIC);
    expect(screen.getByText('Bo')).toBeTruthy();
    expect(screen.getByText('hello')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
  });

  test('a line without a sender is a notice from your server', () => {
    room.messages = [line({ payload: 'Recording starts soon' })];
    const { container } = render(<ChatPanel />);
    expect(container.querySelector('li.system')?.textContent).toContain('Recording starts soon');
  });

  test('text is shown as text, not HTML', () => {
    room.messages = [line({ payload: '<img src=x onerror=alert(1)>', from: { sid: 'PA_b', identity: 'user-b' } })];
    const { container } = render(<ChatPanel />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
  });

  test('Enter sends, Shift+Enter does not, and the box empties after sending', async () => {
    const send = vi.fn(async () => ({ recipients: 1 }));
    room.send = send;
    render(<ChatPanel />);
    const box = screen.getByLabelText('Message') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'first line' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(send).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.keyDown(box, { key: 'Enter' });
    });
    expect(send).toHaveBeenCalledWith('first line');
    expect(box.value).toBe('');
  });

  test('a line that was not sent stays in the box with the reason', async () => {
    room.send = async () => {
      throw new Error('rate_limited');
    };
    render(<ChatPanel />);
    const box = screen.getByLabelText('Message') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'again' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Send'));
    });
    expect(box.value).toBe('again');
    expect(screen.getByRole('alert').textContent).toContain('Not sent');
  });

  test('the composer is off until messages are open', () => {
    room.canSend = false;
    room.state = 'connecting';
    render(<ChatPanel />);
    const box = screen.getByLabelText('Message') as HTMLTextAreaElement;
    expect(box.disabled).toBe(true);
    expect(box.placeholder).toContain('Connecting');
  });

  test('lines that arrive while the drawer is closed are counted as unread', () => {
    room.messages = [line({ from: { sid: 'PA_b', identity: 'user-b' } })];
    const { rerender } = render(<ChatPanel />);
    fireEvent.click(screen.getByText('Chat'));
    room.messages = [...room.messages, line({ from: { sid: 'PA_b', identity: 'user-b' } }), line({ from: { sid: 'PA_b', identity: 'user-b' } })];
    rerender(<ChatPanel />);
    expect(screen.getByLabelText('2 unread')).toBeTruthy();
    fireEvent.click(screen.getByText('Chat'));
    expect(screen.queryByLabelText(/unread/)).toBeNull();
  });
});
