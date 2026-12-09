import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const room = vi.hoisted(() => ({
  canSend: true,
  sent: [] as string[],
  handlers: new Map<string, (e: unknown) => void>(),
  send: async (payload: string) => {
    room.sent.push(payload);
    return { recipients: 1 };
  },
}));
vi.mock('@purpleume/react', () => ({
  useLocalParticipant: () => ({ identity: 'user-me' }),
  useMessages: () => ({ messages: [], state: 'open', canSend: room.canSend, send: room.send }),
  useRoomEvent: (event: string, handler: (e: unknown) => void) => {
    room.handlers.set(event, handler);
  },
}));

const { useReactions } = await import('../src/useReactions');
const { FloatLayer, ReactionBar } = await import('../src/ReactionBar');

function Harness({ who }: { who: string }) {
  const r = useReactions();
  return (
    <>
      <ReactionBar reactions={r} onError={() => {}} />
      <div data-testid="layer">
        <FloatLayer items={r.floating.filter((f) => f.identity === who)} done={r.done} />
      </div>
    </>
  );
}

function deliver(event: string, e: unknown) {
  act(() => room.handlers.get(event)!(e));
}

afterEach(() => {
  cleanup();
  room.sent = [];
  room.canSend = true;
  room.handlers.clear();
  vi.useRealTimers();
});

describe('useReactions', () => {
  test('a click sends the code and floats the emoji over your own tile', async () => {
    render(<Harness who="user-me" />);
    await act(async () => fireEvent.click(screen.getByLabelText('Clap')));
    expect(room.sent).toEqual(['{"r":"clap"}']);
    expect(screen.getByTestId('layer').textContent).toBe('\u{1F44F}');
    expect(screen.getByText(/\u{1F44F} 1/u)).toBeTruthy();
  });

  test("a click within the cooldown is not sent", async () => {
    render(<Harness who="user-me" />);
    await act(async () => fireEvent.click(screen.getByLabelText('Clap')));
    await act(async () => fireEvent.click(screen.getByLabelText('Heart')));
    expect(room.sent).toHaveLength(1);
  });

  test("other people's reactions land on their tile; unknown codes and floods are dropped", () => {
    render(<Harness who="user-b" />);
    deliver('message', { topic: 'reactions', payload: '{"r":"party"}', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 1 });
    deliver('message', { topic: 'reactions', payload: '{"r":"party"}', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 2 });
    deliver('message', { topic: 'reactions', payload: '{"r":"<b>x</b>"}', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 3 });
    deliver('message', { topic: 'chat', payload: '{"r":"clap"}', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 4 });
    expect(screen.getByTestId('layer').textContent).toBe('\u{1F389}');
    expect(screen.getByTestId('layer').querySelector('b')).toBeNull();
  });

  test('the emoji goes after it has floated, and the count after a minute', () => {
    vi.useFakeTimers();
    render(<Harness who="user-b" />);
    deliver('message', { topic: 'reactions', payload: '{"r":"wow"}', from: { sid: 'PA_b', identity: 'user-b' }, sentAt: 1 });
    expect(screen.getByTestId('layer').textContent).toBe('\u{1F62E}');
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByTestId('layer').textContent).toBe('');
    expect(screen.getByText(/\u{1F62E} 1/u)).toBeTruthy();
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByText('No reactions in the last minute')).toBeTruthy();
  });

  test('rateLimited greys the buttons out for retryAfterMs', () => {
    vi.useFakeTimers();
    render(<Harness who="user-b" />);
    deliver('rateLimited', { retryAfterMs: 1500 });
    act(() => vi.advanceTimersByTime(500));
    expect((screen.getByLabelText('Clap') as HTMLButtonElement).disabled).toBe(true);
    act(() => vi.advanceTimersByTime(1500));
    expect((screen.getByLabelText('Clap') as HTMLButtonElement).disabled).toBe(false);
  });

  test('the buttons are off until messages are open', () => {
    room.canSend = false;
    render(<Harness who="user-b" />);
    expect((screen.getByLabelText('Thumbs up') as HTMLButtonElement).disabled).toBe(true);
  });
});
