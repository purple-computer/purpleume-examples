// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

// A stand-in for the SDK's Room: records connect and disconnect calls and
// lets the test fire room events.
const rooms: FakeRoom[] = [];
class FakeRoom {
  token: string;
  listeners = new Map<string, ((e: unknown) => void)[]>();
  disconnected = false;
  remoteParticipants = new Map<string, unknown>();
  localParticipant = {
    identity: 'guest-me',
    name: 'Ana',
    isLocal: true,
    getPublication: () => undefined,
    publishCamera: vi.fn(async () => {}),
    publishMicrophone: vi.fn(async () => {}),
    setMuted: vi.fn(async () => {}),
  };
  constructor(token: string) {
    this.token = token;
  }
  on(ev: string, fn: (e: unknown) => void) {
    this.listeners.set(ev, [...(this.listeners.get(ev) ?? []), fn]);
    return this;
  }
  emit(ev: string, payload: unknown) {
    this.listeners.get(ev)?.forEach((fn) => fn(payload));
  }
  async disconnect() {
    if (this.disconnected) return;
    this.disconnected = true;
    this.emit('disconnected', { reason: 'client_initiated' });
  }
}

vi.mock('@purpleume/rtc', () => ({
  PurpleumeError: class PurpleumeError extends Error {},
  Room: {
    connect: vi.fn(async (token: string) => {
      const r = new FakeRoom(token);
      rooms.push(r);
      return r;
    }),
  },
}));

const { tileOf } = await import('../src/video-room.ts');

let requests: { url: string; body: Record<string, unknown> }[] = [];
beforeEach(() => {
  rooms.length = 0;
  requests = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push({ url, body });
    if (body.room === 'refused') return Response.json({ error: 'room: not yours' }, { status: 403 });
    return Response.json({ token: `token-${requests.length}`, seat: 'seat-1' });
  });
  document.body.innerHTML = '';
});
afterEach(() => vi.unstubAllGlobals());

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() {
  for (let i = 0; i < 5; i++) await tick();
}

function events(types: string[]) {
  const seen: { type: string; detail: unknown }[] = [];
  // Listening on document: the events must bubble out of the shadow root.
  for (const type of types) document.addEventListener(type, (e) => seen.push({ type, detail: (e as CustomEvent).detail }));
  return seen;
}

test('joins with a token from token-url and tells the host page', async () => {
  const seen = events(['joined', 'participant-count']);
  const el = document.createElement('video-room');
  el.setAttribute('token-url', '/api/token');
  el.setAttribute('name', 'Ana');
  el.setAttribute('room', 'lobby');
  document.body.append(el);
  await settle();

  expect(requests).toEqual([{ url: '/api/token', body: { room: 'lobby', name: 'Ana' } }]);
  expect(rooms).toHaveLength(1);
  expect(rooms[0]!.token).toBe('token-1');
  expect(rooms[0]!.localParticipant.publishCamera).toHaveBeenCalled();
  expect(seen.map((s) => s.type)).toEqual(['participant-count', 'joined']);
  expect(seen[1]!.detail).toEqual({ room: 'lobby', identity: 'guest-me' });
  expect(el.shadowRoot!.querySelectorAll('[part="tile"]')).toHaveLength(1);
});

test('no-camera publishes the microphone only, and muted starts it muted', async () => {
  const el = document.createElement('video-room');
  el.setAttribute('token-url', '/api/token');
  el.toggleAttribute('no-camera', true);
  el.toggleAttribute('muted', true);
  el.setAttribute('room', 'lobby');
  document.body.append(el);
  await settle();
  const me = rooms[0]!.localParticipant;
  expect(me.publishCamera).not.toHaveBeenCalled();
  expect(me.publishMicrophone).toHaveBeenCalled();
  expect(me.setMuted).toHaveBeenCalledWith('microphone', true);
  expect(el.shadowRoot!.querySelector('#camera')).toBeNull();
});

test('moving the element in the page keeps the call; removing it leaves', async () => {
  const el = document.createElement('video-room');
  // On the element: once it is out of the page, its events no longer reach document.
  const seen: { type: string; detail: unknown }[] = [];
  el.addEventListener('left', (e) => seen.push({ type: 'left', detail: (e as CustomEvent).detail }));
  el.setAttribute('token-url', '/api/token');
  el.setAttribute('room', 'lobby');
  document.body.append(el);
  await settle();

  // A layout change: out and back in, in the same task.
  const box = document.createElement('section');
  document.body.append(box);
  box.append(el);
  await settle();
  expect(rooms[0]!.disconnected).toBe(false);
  expect(rooms).toHaveLength(1);

  el.remove();
  await settle();
  expect(rooms[0]!.disconnected).toBe(true);
  expect(seen).toEqual([{ type: 'left', detail: { reason: 'client_initiated' } }]);
});

test('changing room leaves the old one and joins the new one', async () => {
  const el = document.createElement('video-room');
  el.setAttribute('token-url', '/api/token');
  el.setAttribute('room', 'lobby');
  document.body.append(el);
  await settle();
  el.setAttribute('room', 'team-2');
  await settle();
  expect(rooms).toHaveLength(2);
  expect(rooms[0]!.disconnected).toBe(true);
  expect(rooms[1]!.disconnected).toBe(false);
  expect(requests.at(-1)!.body.room).toBe('team-2');
});

test('a refused token becomes an error event, and no room is joined', async () => {
  const seen = events(['error']);
  const el = document.createElement('video-room');
  el.setAttribute('token-url', '/api/token');
  el.setAttribute('room', 'refused');
  document.body.append(el);
  await settle();
  expect(rooms).toHaveLength(0);
  expect(seen).toEqual([{ type: 'error', detail: { message: 'room: not yours', code: undefined } }]);
  expect(el.shadowRoot!.querySelector('[role="alert"]')!.textContent).toBe('room: not yours');
});

test('a remote tile carries the microphone, your own does not', () => {
  const mic = { id: 'mic' };
  const pubs: Record<string, { muted: boolean; track: object }> = { microphone: { muted: true, track: mic } };
  const p = (isLocal: boolean) => ({ identity: 'x', name: 'X', isLocal, getPublication: (s: string) => pubs[s] }) as never;
  expect(tileOf(p(false))).toMatchObject({ microphone: mic, micMuted: true, camera: undefined });
  expect(tileOf(p(true)).microphone).toBeUndefined();
});
