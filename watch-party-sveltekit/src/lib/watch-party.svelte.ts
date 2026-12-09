// The party as runes, with @purpleume/rtc: the player, the playback messages,
// the late joiner's question, drift correction, reactions and the microphone
// choice. Only the browser creates one (in onMount), so the SDK never runs
// during server rendering.
import { PurpleumeError, Room, type Participant, type RoomEventName, type RoomMessageEvent, type Track } from '@purpleume/rtc';
import type { Attachment } from 'svelte/attachments';

import {
  accept,
  correction,
  decode,
  encode,
  expectedPosition,
  micMuted,
  PLAYBACK_TOPIC,
  REACTION_TOPIC,
  REACTIONS,
  START,
  type Anchored,
  type PlaybackMessage,
  type PlaybackState,
} from './playback.ts';
import { tokenSource, type Session } from './session.ts';

/** What a tile shows for one participant. */
export interface Tile {
  identity: string;
  label: string;
  initial: string;
  video: Track | undefined;
  audio: Track | undefined;
}

/** The tile of a participant, read from the SDK's objects as they are now. */
export function tileOf(p: Participant): Tile {
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  const name = p.name ?? p.identity;
  return {
    identity: p.identity,
    label: `${p.isLocal ? `${name} (you)` : name}${microphone?.muted ? ' · muted' : ''}`,
    initial: name.slice(0, 1),
    video: camera?.track && !camera.muted ? camera.track : undefined,
    // You do not hear yourself.
    audio: p.isLocal ? undefined : microphone?.track,
  };
}

/** A message for a caught error. */
export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
    if (err.code === 'limit_exceeded' && err.limit === 'room_participants') return 'This party is full.';
    return `${err.code}: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

// The room changes in place. These are the events after which the page has
// something new to show.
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
  'playbackBlocked',
  'messagesState',
];

export class WatchParty {
  // $state.raw: replaced, never mutated, and never wrapped in a deep proxy, so
  // the SDK's Track objects reach track.attach as they are.
  people = $state.raw<Tile[]>([]);
  joined = $state(false);
  reconnecting = $state(false);
  soundBlocked = $state(false);
  canReact = $state(false);
  mutedByServer = $state(false);
  note = $state('');
  playing = $state(false);
  position = $state(0);
  duration = $state(0);
  needsClick = $state(false);
  floating = $state.raw<{ id: number; emoji: string }[]>([]);
  // The microphone: each person chooses to mute it while the film plays, and
  // can hold Talk to speak anyway.
  muteWhilePlaying = $state(false);
  holdingTalk = $state(false);
  mutedByChoice = $state(false);

  readonly session: Session;
  readonly #onLeft: (why: string) => void;
  #room: Room | undefined;
  #film: HTMLVideoElement | undefined;
  #anchored: Anchored = { state: START, at: performance.now() };
  #seeking = false;
  // In step with the party: a state arrived, or nobody answered the hello.
  #inStep = false;
  #floatId = 0;
  #helloTimers: ReturnType<typeof setTimeout>[] = [];
  #driftTimer: ReturnType<typeof setInterval> | undefined;
  #left = false;

  constructor(session: Session, onLeft: (why: string) => void) {
    this.session = session;
    this.#onLeft = onLeft;
  }

  /** {@attach party.film} on the <video> of the film. */
  film: Attachment<HTMLVideoElement> = (el) => {
    this.#film = el;
    return () => (this.#film = undefined);
  };

  #refresh(): void {
    const r = this.#room;
    this.people = r ? [r.localParticipant, ...r.remoteParticipants.values()].map(tileOf) : [];
    this.reconnecting = r?.state === 'reconnecting';
    this.soundBlocked = (r?.playbackBlockedElements.length ?? 0) > 0;
    this.canReact = r?.messagesState === 'open' && r.localParticipant.permissions.canSendMessages;
    this.mutedByServer = r?.localParticipant.getPublication('microphone')?.mutedByServer ?? false;
    this.syncMic();
  }

  /** Puts the local player where the party is. */
  #apply(next: PlaybackState): void {
    this.#anchored = { state: next, at: performance.now() };
    this.playing = next.playing;
    const el = this.#film;
    if (!el) return;
    if (Math.abs(el.currentTime - next.position) > 0.25) el.currentTime = next.position;
    if (next.playing) el.play().then(() => (this.needsClick = false), () => (this.needsClick = true));
    else el.pause();
  }

  /** The state now, with the position moved on while playing. */
  #current(): PlaybackState {
    return { playing: this.#anchored.state.playing, position: expectedPosition(this.#anchored, performance.now(), this.#film?.duration || Infinity) };
  }

  #send(message: PlaybackMessage, to?: string): void {
    this.#room?.sendMessage(encode(message), { topic: PLAYBACK_TOPIC, to }).catch((err: Error) => console.warn(`${message.t} not sent:`, err.message));
  }

  /** Someone here pressed play, pause or moved the slider: apply it and tell everyone. */
  command(next: PlaybackState): void {
    this.#apply(next);
    this.#inStep = true;
    this.#send({ t: 'state', ...next });
  }

  togglePlay(): void {
    this.command({ playing: !this.playing, position: this.#film?.currentTime ?? 0 });
  }

  // purpleume:excerpt start
  // Playback commands of the others, late joiners asking where the party is,
  // and reactions.
  #onMessage(ev: RoomMessageEvent): void {
    if (ev.topic === REACTION_TOPIC) {
      if ((REACTIONS as readonly string[]).includes(ev.payload)) this.#float(ev.payload);
      return;
    }
    if (ev.topic !== PLAYBACK_TOPIC) return;
    const message = decode(ev.payload);
    if (message?.t === 'state' && accept(message, this.#inStep)) {
      this.#apply(message);
      this.#inStep = true;
    } else if (message?.t === 'hello' && ev.from && this.#inStep) {
      // Everyone in step answers, to the one who asked only.
      this.#send({ t: 'state', ...this.#current(), reply: true }, ev.from.identity);
    }
  }

  // When messages open (and again after a reconnect), ask where the party is.
  // Nobody answers in an empty room: after two seconds the party is ours, paused at 0.
  #askWhereThePartyIs(r: Room): void {
    this.#helloTimers.forEach(clearTimeout);
    this.#inStep = false;
    const ask = (tries: number) =>
      r.sendMessage(encode({ t: 'hello' }), { topic: PLAYBACK_TOPIC }).catch(() => {
        if (tries < 3) this.#helloTimers.push(setTimeout(() => ask(tries + 1), 1000));
      });
    void ask(1);
    this.#helloTimers = [setTimeout(() => (this.#inStep = true), 2000)];
  }
  // purpleume:excerpt end

  #float(emoji: string): void {
    this.floating = [...this.floating.slice(-7), { id: ++this.#floatId, emoji }];
  }

  /** Joins the room and starts the drift check. */
  async start(): Promise<void> {
    // Every two seconds, bring this player back into line if it drifted.
    this.#driftTimer = setInterval(() => {
      const el = this.#film;
      if (!el || el.readyState < 1) return;
      const seek = correction(el.currentTime, this.#anchored, performance.now(), el.duration || Infinity);
      if (seek !== null) el.currentTime = seek;
      if (this.#anchored.state.playing && el.paused) el.play().catch(() => (this.needsClick = true));
    }, 2000);

    const getToken = tokenSource(this.session);
    let r: Room;
    try {
      // Small tiles get a small layer of each camera (adaptiveStream).
      r = await Room.connect(await getToken(), { getToken, messages: true, adaptiveStream: true });
    } catch (err) {
      this.#onLeft(describe(err));
      return;
    }
    if (this.#left) return void (await r.disconnect()); // the page was left while connecting
    this.#room = r;
    this.joined = true;
    for (const event of REFRESH_ON) r.on(event, () => this.#refresh());
    r.on('message', (ev) => this.#onMessage(ev));
    r.on('messagesState', ({ state }) => {
      if (state === 'open') this.#askWhereThePartyIs(r);
    });
    r.on('disconnected', ({ reason, error }) => {
      this.#room = undefined;
      this.joined = false;
      this.#onLeft(error ? describe(error) : `Left the party: ${reason}`);
    });
    // The first state is set before connect resolves.
    if (r.messagesState === 'open') this.#askWhereThePartyIs(r);
    this.#refresh();
    try {
      // Small tiles: capture a small picture, which also keeps the upload low.
      await r.localParticipant.publishCamera({ width: 640, height: 360 });
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      this.note = `Camera or microphone: ${describe(err)}`;
    }
    this.#refresh();
  }

  /** The page is going away: stop the timers and leave. */
  stop(): void {
    this.#left = true;
    clearInterval(this.#driftTimer);
    this.#helloTimers.forEach(clearTimeout);
    void this.#room?.disconnect();
  }

  /** Mutes or unmutes the microphone as the person chose. Reads runes, so an $effect can call it. */
  syncMic(): void {
    const muted = micMuted(this.playing, this.muteWhilePlaying, this.holdingTalk, this.mutedByChoice);
    const pub = this.#room?.localParticipant.getPublication('microphone');
    if (!pub || pub.mutedByPublisher === muted) return;
    // A mute from the server cannot be lifted here: setMuted(false) rejects.
    this.#room?.localParticipant
      .setMuted(pub, muted)
      .then(() => this.#refresh())
      .catch(() => {});
  }

  react(emoji: string): void {
    this.#room
      ?.sendMessage(emoji, { topic: REACTION_TOPIC })
      .then(() => this.#float(emoji))
      .catch(() => {});
  }

  resumeSound(): void {
    this.#room?.resumePlayback().then(() => this.#refresh(), () => {});
  }

  playHere(): void {
    this.#apply(this.#current());
  }

  /** disconnect() tells the server at once, so the others see you leave. */
  leave(): void {
    void this.#room?.disconnect();
  }

  loaded(el: HTMLVideoElement): void {
    this.duration = el.duration;
    this.#apply(this.#current()); // a late joiner may have the state before the video
  }

  timeUpdate(el: HTMLVideoElement): void {
    if (!this.#seeking) this.position = el.currentTime;
  }

  // Moving the slider only moves it; letting go sends one seek, not one per step.
  slide(value: number): void {
    this.#seeking = true;
    this.position = value;
  }

  commitSeek(): void {
    if (!this.#seeking) return;
    this.#seeking = false;
    this.command({ playing: this.playing, position: this.position });
  }

  ended(): void {
    this.command({ playing: false, position: this.duration });
  }
}
