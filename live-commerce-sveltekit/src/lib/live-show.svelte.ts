// The show in the browser as runes, with @purpleume/rtc: joining with the role
// the server gives, the host's camera and microphone, the product card,
// comments, the pin and Buy. Only LiveShow.svelte creates one, in onMount,
// which runs in the browser alone, so the SDK never runs during server
// rendering.
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName, RoomMessageEvent, SendMessageOptions } from '@purpleume/rtc';

import type { Card } from './products.ts';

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

/** The token endpoint starts the host's identity with "host-" (src/lib/server/shop.ts). */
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
  const body = (await res.json().catch(() => ({}))) as { token?: string; error?: string; message?: string };
  if (!res.ok || !body.token) throw new Error(body.error ?? body.message ?? `The server answered ${res.status}.`);
  return body.token;
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

export class LiveShow {
  status = $state('Connecting...');
  card = $state.raw<Card | null>(null);
  comments = $state.raw<Comment[]>([]);
  pinned = $state.raw<Pin | null>(null);
  checkout = $state.raw<Card | null>(null);
  note = $state('');
  connected = $state(false);

  // The Room stays a plain field: never wrapped in a $state proxy. `#version`
  // tells the $derived view below when the room changed inside.
  #room: Room | null = null;
  #version = $state(0);
  #seq = 0;
  #stopped = false;
  readonly role: Role;
  readonly #name: string;

  constructor(role: Role, name: string) {
    this.role = role;
    this.#name = name;
  }

  #refresh = () => void this.#version++;

  async join(): Promise<void> {
    let r: Room;
    try {
      r = await Room.connect(await getToken(), { getToken, messages: true });
    } catch (err) {
      this.status = `Could not join: ${message(err)}`;
      return;
    }
    if (this.#stopped) return void r.disconnect();
    this.#room = r;
    this.connected = true;
    for (const event of REFRESH_ON) r.on(event, this.#refresh);
    r.on('disconnected', ({ reason }) => {
      this.status = `The show ended for you: ${reason}.`;
      this.#refresh();
    });
    r.on('message', (e) => this.#onMessage(e));
    this.status = this.role === 'host' ? 'You are live.' : 'Watching.';
    // Messages reach only who is connected: the card on screen comes from the server.
    const res = await fetch('/api/show');
    if (res.ok) this.card = ((await res.json()) as { card: Card | null }).card;
    if (this.role === 'host') {
      try {
        // Simulcast is on by default: viewers on a slow connection get a smaller layer.
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        this.note = `Camera or microphone: ${message(err)}`;
      }
    }
    this.#refresh();
  }

  #onMessage({ topic, payload, from, participant }: RoomMessageEvent): void {
    // The product card comes from your server only: no `from`.
    if (topic === 'product' && !from) {
      const c = parse<Card>(payload);
      if (c) this.card = c;
    }
    if (topic === 'comment' && from) {
      this.#addComment({ from: participant?.name ?? from.identity, identity: from.identity, text: payload.slice(0, 200) });
    }
    // A pin counts only when the host sent it; purpleUMe fills in `from`.
    if (topic === 'pin' && from && isHost(from.identity)) this.pinned = parse<Pin>(payload);
  }

  #addComment(c: Omit<Comment, 'key'>): void {
    this.comments = [...this.comments.slice(-49), { key: ++this.#seq, ...c }];
  }

  /**
   * Sends a message, once more after a moment when the messages are not
   * connected yet: right after joining they can still be opening.
   */
  async #send(payload: string, options: SendMessageOptions): Promise<void> {
    const r = this.#room;
    if (!r) return;
    try {
      await r.sendMessage(payload, options);
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await r.sendMessage(payload, options);
    }
  }

  show = async (productId: string): Promise<void> => {
    const r = await post('/api/show', { productId });
    if (!r.ok) {
      this.note = String(r.body.error ?? r.body.message ?? 'Not shown.');
      return;
    }
    // REST messages reach everyone, the host's page too; set it here anyway.
    this.card = r.body.card as Card;
  };

  comment = async (text: string): Promise<void> => {
    const r = this.#room;
    if (!r) return;
    try {
      await this.#send(text.slice(0, 200), { topic: 'comment' });
      // Your own messages do not come back to you.
      this.#addComment({ from: `${this.#name} (you)`, identity: r.localParticipant.identity, text });
    } catch (err) {
      this.note = `Not sent: ${message(err)}`;
    }
  };

  pin = async (c: Comment): Promise<void> => {
    const p: Pin = { from: c.from, text: c.text };
    try {
      await this.#send(JSON.stringify(p), { topic: 'pin' });
      this.pinned = p;
    } catch (err) {
      this.note = `Not pinned: ${message(err)}`;
    }
  };

  buy = async (c: Card): Promise<void> => {
    const r = await post('/api/buy', { productId: c.id });
    this.checkout = null;
    this.note = r.ok
      ? `Thank you! Order ${String((r.body.order as { id: string }).id).slice(0, 12)} is placed.`
      : String(r.body.error ?? r.body.message ?? 'The order did not go through.');
  };

  resumePlayback = async (): Promise<void> => {
    await this.#room?.resumePlayback();
    this.#refresh();
  };

  /** What the page shows, read again whenever `#version` changes. */
  view = $derived.by(() => {
    void this.#version;
    const r = this.#room;
    if (!r) return null;
    const people: (LocalParticipant | RemoteParticipant)[] = [r.localParticipant, ...r.remoteParticipants.values()];
    const host = people.find((p) => isHost(p.identity));
    const camera = host?.getPublication('camera');
    return {
      host,
      isLocalHost: host?.isLocal ?? false,
      camera: camera && !camera.muted ? camera.track : undefined,
      microphone: host && !host.isLocal ? host.getPublication('microphone')?.track : undefined,
      watching: r.remoteParticipants.size + 1,
      reconnecting: r.state === 'reconnecting',
      canComment: r.messagesState === 'open' && r.localParticipant.permissions.canSendMessages,
      playbackBlocked: r.playbackBlockedElements.length > 0,
      self: r.localParticipant.identity,
    };
  });

  leave = (): void => {
    this.#stopped = true;
    void this.#room?.disconnect();
  };
}
