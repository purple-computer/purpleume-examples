// The show in the browser, with @purpleume/rtc: joining with the role the
// server gives, the host's camera and microphone, the product card, comments,
// the pin and Buy. Used by LiveShow.client.vue only, so it never runs during
// server rendering.
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName, RoomMessageEvent, SendMessageOptions } from '@purpleume/rtc';

import type { Card } from '#shared/products';

export type Role = 'host' | 'viewer';
export type Comment = { key: number; from: string; identity: string; text: string };
export type Pin = { from: string; text: string };

// The room object changes in place. These are the events after which the
// page has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'reconnecting',
  'reconnected',
  'messagesState',
  'playbackBlocked',
];

/** The token route starts the host's identity with "host-" (server/lib/shop.ts). */
export const isHost = (identity: string) => identity.startsWith('host-');

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
}

function parse<T>(payload: string): T | null {
  try {
    return JSON.parse(payload) as T;
  } catch {
    return null;
  }
}

// With getToken, the SDK fetches a new token when it has to reconnect.
async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body.token;
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, body: await res.json().catch(() => ({})) };
}

export function useLiveShow(role: Role, name: string) {
  // shallowRef: Vue must not wrap the SDK's objects in proxies. `version`
  // tells the template when the room changed inside.
  const room = shallowRef<Room | null>(null);
  const version = ref(0);
  const status = ref('Connecting...');
  const card = ref<Card | null>(null);
  const comments = ref<Comment[]>([]);
  const pinned = ref<Pin | null>(null);
  const checkout = ref<Card | null>(null);
  const note = ref('');
  let seq = 0;
  let stopped = false;
  const refresh = () => version.value++;

  async function join(): Promise<void> {
    let r: Room;
    try {
      r = await Room.connect(await getToken(), { getToken, messages: true });
    } catch (err) {
      status.value = `Could not join: ${message(err)}`;
      return;
    }
    if (stopped) return void r.disconnect();
    room.value = markRaw(r);
    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('disconnected', ({ reason }) => {
      status.value = `The show ended for you: ${reason}.`;
      refresh();
    });
    r.on('message', onMessage);
    status.value = role === 'host' ? 'You are live.' : 'Watching.';
    // Messages reach only who is connected: the card on screen comes from the server.
    const res = await fetch('/api/show');
    if (res.ok) card.value = (await res.json()).card;
    if (role === 'host') {
      try {
        // Simulcast is on by default: viewers on a slow connection get a smaller layer.
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        note.value = `Camera or microphone: ${message(err)}`;
      }
    }
    refresh();
  }

  function onMessage({ topic, payload, from, participant }: RoomMessageEvent): void {
    // The product card comes from your server only: no `from`.
    if (topic === 'product' && !from) {
      const c = parse<Card>(payload);
      if (c) card.value = c;
    }
    if (topic === 'comment' && from) {
      comments.value = [...comments.value.slice(-49), { key: ++seq, from: participant?.name ?? from.identity, identity: from.identity, text: payload.slice(0, 200) }];
    }
    // A pin counts only when the host sent it; purpleUMe fills in `from`.
    if (topic === 'pin' && from && isHost(from.identity)) pinned.value = parse<Pin>(payload);
  }

  /**
   * Sends a message, once more after a moment when the messages are not
   * connected yet: right after joining they can still be opening.
   */
  async function send(payload: string, options: SendMessageOptions): Promise<void> {
    const r = room.value;
    if (!r) return;
    try {
      await r.sendMessage(payload, options);
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await r.sendMessage(payload, options);
    }
  }

  async function show(productId: string): Promise<void> {
    const r = await post('/api/show', { productId });
    if (!r.ok) {
      note.value = String(r.body.error ?? 'Not shown.');
      return;
    }
    // REST messages reach everyone, the host's page too; set it here anyway.
    card.value = r.body.card as Card;
  }

  async function comment(text: string): Promise<void> {
    const r = room.value;
    if (!r) return;
    try {
      await send(text.slice(0, 200), { topic: 'comment' });
      // Your own messages do not come back to you.
      comments.value = [...comments.value.slice(-49), { key: ++seq, from: `${name} (you)`, identity: r.localParticipant.identity, text }];
    } catch (err) {
      note.value = `Not sent: ${message(err)}`;
    }
  }

  async function pin(c: Comment): Promise<void> {
    const p: Pin = { from: c.from, text: c.text };
    try {
      await send(JSON.stringify(p), { topic: 'pin' });
      pinned.value = p;
    } catch (err) {
      note.value = `Not pinned: ${message(err)}`;
    }
  }

  async function buy(c: Card): Promise<void> {
    const r = await post('/api/buy', { productId: c.id });
    checkout.value = null;
    note.value = r.ok
      ? `Thank you! Order ${String((r.body.order as { id: string }).id).slice(0, 12)} is placed.`
      : String(r.body.error ?? 'The order did not go through.');
  }

  async function resumePlayback(): Promise<void> {
    await room.value?.resumePlayback();
    refresh();
  }

  // What the template shows, read again whenever `version` changes.
  const view = computed(() => {
    void version.value;
    const r = room.value;
    if (!r) return null;
    const people: (LocalParticipant | RemoteParticipant)[] = [r.localParticipant, ...r.remoteParticipants.values()];
    const host = people.find((p) => isHost(p.identity));
    return {
      host,
      camera: host?.getPublication('camera'),
      microphone: host?.getPublication('microphone'),
      watching: r.remoteParticipants.size + 1,
      reconnecting: r.state === 'reconnecting',
      canComment: r.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
      playbackBlocked: r.playbackBlockedElements.length > 0,
      self: r.localParticipant.identity,
    };
  });

  onMounted(() => void join());
  onBeforeUnmount(() => {
    stopped = true;
    void room.value?.disconnect();
  });

  return { room, status, card, comments, pinned, checkout, note, view, show, comment, pin, buy, resumePlayback };
}
