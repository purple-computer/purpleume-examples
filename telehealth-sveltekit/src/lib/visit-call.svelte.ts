// The visit as runes, the same for both sides: the other person, yourself,
// the chat and the connection state. Only the browser creates one (in
// onMount), so the SDK never runs during server rendering.
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';

import { call, describeError } from './describe.ts';

/** What a tile needs to know about one participant. */
export interface Tile {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  microphone: Track | undefined;
  micMuted: boolean;
}

export interface ChatLine {
  who: string;
  text: string;
}

export type Status = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** The tile of a participant, read from the SDK's objects as they are now. */
export function tileOf(p: Participant, label = p.name ?? p.identity): Tile {
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: label,
    isLocal: p.isLocal,
    camera: p.getPublication('camera')?.track,
    microphone: p.isLocal ? undefined : mic?.track, // your own sound is not played back
    micMuted: mic?.muted ?? false,
  };
}

/**
 * Sends a chat line. Right after joining, the message channel can still be
 * opening and the send fails with not_connected: wait a little and try again.
 */
export async function sendWithRetry(send: () => Promise<unknown>, attempts = 4, delayMs = 500): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await send();
      return;
    } catch (err) {
      if (!(err instanceof PurpleumeError) || err.code !== 'not_connected' || attempt >= attempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs * attempt));
    }
  }
}

export class VisitCall {
  // $state.raw: replaced, never mutated, and never wrapped in a deep proxy, so
  // the SDK's Track objects reach track.attach as they are.
  peer = $state.raw<Tile>();
  self = $state.raw<Tile>();
  lines = $state.raw<ChatLine[]>([]);
  status = $state<Status>('idle');
  error = $state('');
  endReason = $state('');
  peerLeft = $state('');
  micMuted = $state(false);
  cameraOff = $state(false);
  soundBlocked = $state(false);

  #room: Room | undefined;
  readonly #tokenPath: string;

  /**
   * @param tokenPath the route that mints this side's token: it checks the
   *   cookie and the visit every time, also when the SDK reconnects.
   */
  constructor(tokenPath: string) {
    this.#tokenPath = tokenPath;
  }

  #getToken = async () => (await call<{ token: string }>('POST', this.#tokenPath)).token;

  #refresh(): void {
    const r = this.#room;
    const other = r ? [...r.remoteParticipants.values()][0] : undefined;
    this.peer = other ? tileOf(other) : undefined;
    this.self = r ? tileOf(r.localParticipant, 'You') : undefined;
    this.micMuted = r?.localParticipant.getPublication('microphone')?.muted ?? false;
    this.cameraOff = r?.localParticipant.getPublication('camera')?.muted ?? false;
  }

  async join(): Promise<void> {
    if (this.#room || this.status === 'connecting') return;
    this.status = 'connecting';
    this.error = '';
    try {
      // purpleume:excerpt start
      // The token route answers only once the clinician has admitted this
      // patient. getToken: the SDK calls the same route by itself when it
      // reconnects, and the route checks the visit again.
      const r = await Room.connect(await this.#getToken(), { getToken: this.#getToken, messages: true });
      if (this.status !== 'connecting') return void (await r.disconnect()); // the page was left meanwhile
      this.#room = r;
      for (const e of ['trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) r.on(e, () => this.#refresh());
      r.on('participantJoined', () => {
        this.peerLeft = '';
        this.#refresh();
      });
      r.on('participantLeft', ({ reason }) => {
        this.peerLeft = reason ?? 'left';
        this.#refresh();
      });
      r.on('message', ({ payload, topic, participant }) => {
        if (topic === 'chat') this.lines = [...this.lines, { who: participant?.name ?? 'Them', text: payload }];
      });
      // End visit closes the room: both sides get disconnected with room_closed.
      r.on('disconnected', ({ reason, error }) => {
        this.status = 'disconnected';
        this.endReason = reason;
        if (error) this.error = describeError(error);
        this.#room = undefined;
        this.#refresh();
      });
      // purpleume:excerpt end
      r.on('playbackBlocked', () => (this.soundBlocked = true));
      r.on('reconnecting', () => (this.status = 'reconnecting'));
      r.on('reconnected', () => {
        this.status = 'connected';
        this.#refresh();
      });
      this.status = 'connected';
      this.#refresh();
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      this.#refresh();
    } catch (err) {
      this.error = describeError(err);
      await this.#room?.disconnect();
      this.#room = undefined;
      this.status = 'disconnected';
      this.#refresh();
    }
  }

  async say(text: string): Promise<void> {
    const r = this.#room;
    const line = text.trim().slice(0, 500);
    if (!r || !line) return;
    try {
      await sendWithRetry(() => r.sendMessage(line, { topic: 'chat' }));
      this.lines = [...this.lines, { who: 'You', text: line }];
    } catch (err) {
      this.error = `The message was not sent: ${describeError(err)}`;
    }
  }

  async toggle(source: 'camera' | 'microphone'): Promise<void> {
    const r = this.#room;
    if (!r) return;
    const muted = source === 'camera' ? this.cameraOff : this.micMuted;
    try {
      await r.localParticipant.setMuted(source, !muted);
    } catch (err) {
      this.error = describeError(err);
    }
    this.#refresh();
  }

  async resumeSound(): Promise<void> {
    await this.#room?.resumePlayback();
    this.soundBlocked = false;
  }

  async leave(): Promise<void> {
    if (this.status === 'connecting') this.status = 'disconnected';
    await this.#room?.disconnect();
  }
}
