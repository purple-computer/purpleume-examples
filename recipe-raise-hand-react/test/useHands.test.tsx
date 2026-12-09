import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent } from '@testing-library/react';

// The hooks of @purpleume/react read a room; here they are driven by the test.
const room = vi.hoisted(() => ({
  me: 'guest-00000000-0000-4000-8000-00000000000a',
  state: 'open',
  canSend: true,
  sent: [] as { payload: string; to?: string | readonly string[] }[],
  handlers: new Map<string, (e: unknown) => void>(),
  // The SDK's send is the same function on every render; so is this one.
  send: async (payload: string, options?: { to?: string }) => {
    room.sent.push({ payload, ...(options?.to ? { to: options.to } : {}) });
    return { recipients: 1 };
  },
}));
vi.mock('@purpleume/react', () => ({
  useLocalParticipant: () => ({ identity: room.me }),
  useMessages: () => ({
    messages: [],
    state: room.state,
    canSend: room.canSend,
    send: room.send,
  }),
  useRoomEvent: (event: string, handler: (e: unknown) => void) => {
    room.handlers.set(event, handler);
  },
  useParticipants: () => [
    { identity: room.me, name: 'Me' },
    { identity: 'guest-00000000-0000-4000-8000-00000000000b', name: 'Bo' },
  ],
}));

const { useHands } = await import('../src/useHands');
const { HandPanel } = await import('../src/HandPanel');

const BO = 'guest-00000000-0000-4000-8000-00000000000b';

function Harness() {
  const hands = useHands();
  return (
    <>
      <button onClick={() => void hands.toggle()}>{hands.raised ? 'Lower hand' : 'Raise hand'}</button>
      <HandPanel hands={hands} />
    </>
  );
}

function deliver(event: string, e: unknown) {
  act(() => room.handlers.get(event)!(e));
}

afterEach(() => {
  cleanup();
  room.me = 'guest-00000000-0000-4000-8000-00000000000a';
  room.sent = [];
  room.handlers.clear();
});

describe('useHands', () => {
  test('says hello once messages are open, and raising sends up and shows your hand', async () => {
    render(<Harness />);
    expect(room.sent[0]).toEqual({ payload: '{"hello":true}' });
    await act(async () => fireEvent.click(screen.getByText('Raise hand')));
    expect(room.sent.at(-1)).toEqual({ payload: '{"up":true}' });
    expect(screen.getByText('Lower hand')).toBeTruthy();
    expect(screen.getByText('Raised hands (1)')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByText('Lower hand')));
    expect(room.sent.at(-1)).toEqual({ payload: '{"up":false}' });
    expect(screen.getByText('No hands up')).toBeTruthy();
  });

  test("other people's hands come from messages and go when they leave", () => {
    render(<Harness />);
    deliver('message', { topic: 'hand', payload: '{"up":true}', from: { sid: 'PA_b', identity: BO }, sentAt: 1000 });
    expect(screen.getByText('Bo')).toBeTruthy();
    deliver('participantLeft', { participant: { identity: BO }, reason: 'left' });
    expect(screen.queryByText('Bo')).toBeNull();
  });

  test('answers a hello only to the newcomer, and only with a hand up', async () => {
    render(<Harness />);
    room.sent = [];
    deliver('message', { topic: 'hand', payload: '{"hello":true}', from: { sid: 'PA_b', identity: BO }, sentAt: 1000 });
    expect(room.sent).toEqual([]);
    await act(async () => fireEvent.click(screen.getByText('Raise hand')));
    room.sent = [];
    deliver('message', { topic: 'hand', payload: '{"hello":true}', from: { sid: 'PA_b', identity: BO }, sentAt: 2000 });
    await act(async () => {});
    expect(room.sent).toHaveLength(1);
    expect(room.sent[0].to).toBe(BO);
    expect(JSON.parse(room.sent[0].payload)).toMatchObject({ up: true, since: expect.any(Number) });
  });

  test('a guest sees no Lower buttons; a host lowers a hand for someone', async () => {
    const { unmount } = render(<Harness />);
    deliver('message', { topic: 'hand', payload: '{"up":true}', from: { sid: 'PA_b', identity: BO }, sentAt: 1000 });
    expect(screen.queryByText('Lower')).toBeNull();
    unmount();

    room.me = 'host-00000000-0000-4000-8000-0000000000aa';
    render(<Harness />);
    deliver('message', { topic: 'hand', payload: '{"up":true}', from: { sid: 'PA_b', identity: BO }, sentAt: 1000 });
    await act(async () => fireEvent.click(screen.getByText('Lower')));
    expect(room.sent.at(-1)).toEqual({ payload: JSON.stringify({ lower: BO }) });
    expect(screen.getByText('No hands up')).toBeTruthy();
  });

  test('a host command from a guest is ignored', () => {
    render(<Harness />);
    deliver('message', { topic: 'hand', payload: '{"up":true}', from: { sid: 'PA_b', identity: BO }, sentAt: 1000 });
    deliver('message', { topic: 'hand', payload: '{"lowerAll":true}', from: { sid: 'PA_c', identity: 'guest-00000000-0000-4000-8000-00000000000c' }, sentAt: 2000 });
    expect(screen.getByText('Bo')).toBeTruthy();
  });

  test('names are text, not HTML', () => {
    const { container } = render(<Harness />);
    deliver('message', { topic: 'hand', payload: '{"up":true}', from: { sid: 'PA_x', identity: 'guest-<img src=x>' }, sentAt: 1000 });
    expect(container.querySelector('img')).toBeNull();
  });
});
