import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  type ParticipantState,
  useCamera,
  useMessages,
  useMicrophone,
  useParticipants,
  usePlaybackBlocked,
  useRoom,
  useRoomEvent,
  VideoTrack,
} from '@purpleume/react';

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
} from './playback';
import type { Session } from './session';

export function Party({ session }: { session: Session }) {
  const { room, state, disconnect } = useRoom();
  const participants = useParticipants();
  // Small tiles: capture a small picture, which also keeps the upload low.
  const camera = useCamera({ width: 640, height: 360 });
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  // Reactions arrive through this hook; its state also says when messages are open.
  const reactions = useMessages(REACTION_TOPIC, { limit: 30 });

  const film = useRef<HTMLVideoElement>(null);
  const anchored = useRef<Anchored>({ state: START, at: performance.now() });
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [needsClick, setNeedsClick] = useState(false);
  const seeking = useRef(false);
  // In step with the party: a state arrived, or nobody answered the hello.
  const inStep = useRef(false);

  // Publish the camera and the microphone once, when the party is joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  /** Puts the local player where the party is. */
  const apply = useCallback((next: PlaybackState) => {
    anchored.current = { state: next, at: performance.now() };
    setPlaying(next.playing);
    const el = film.current;
    if (!el) return;
    if (Math.abs(el.currentTime - next.position) > 0.25) el.currentTime = next.position;
    if (next.playing) el.play().then(() => setNeedsClick(false), () => setNeedsClick(true));
    else el.pause();
  }, []);

  /** The state now, with the position moved on while playing. */
  const current = useCallback((): PlaybackState => {
    const a = anchored.current;
    return { playing: a.state.playing, position: expectedPosition(a, performance.now(), film.current?.duration || Infinity) };
  }, []);

  const send = useCallback(
    (message: PlaybackMessage, to?: string) => {
      room?.sendMessage(encode(message), { topic: PLAYBACK_TOPIC, to }).catch((err: Error) => console.warn(`${message.t} not sent:`, err.message));
    },
    [room],
  );

  /** Someone here pressed play, pause or moved the slider: apply it and tell everyone. */
  const command = useCallback(
    (next: PlaybackState) => {
      apply(next);
      inStep.current = true;
      send({ t: 'state', ...next });
    },
    [apply, send],
  );

  function commitSeek(e: { currentTarget: HTMLInputElement }) {
    if (!seeking.current) return;
    seeking.current = false;
    command({ playing, position: Number(e.currentTarget.value) });
  }

  // purpleume:excerpt start
  // Playback commands of the others, and late joiners asking where the party is.
  useRoomEvent('message', (ev) => {
    if (ev.topic !== PLAYBACK_TOPIC) return;
    const message = decode(ev.payload);
    if (message?.t === 'state' && accept(message, inStep.current)) {
      apply(message);
      inStep.current = true;
    } else if (message?.t === 'hello' && ev.from && inStep.current) {
      // Everyone in step answers, to the one who asked only.
      send({ t: 'state', ...current(), reply: true }, ev.from.identity);
    }
  });

  // When messages open (and again after a reconnect), ask where the party is.
  // Nobody answers in an empty room: after two seconds the party is ours, paused at 0.
  useEffect(() => {
    if (reactions.state !== 'open' || !room) return;
    inStep.current = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const ask = (tries: number) =>
      room.sendMessage(encode({ t: 'hello' }), { topic: PLAYBACK_TOPIC }).catch(() => {
        if (tries < 3) retry = setTimeout(() => ask(tries + 1), 1000);
      });
    void ask(1);
    const alone = setTimeout(() => (inStep.current = true), 2000);
    return () => [retry, alone].forEach(clearTimeout);
  }, [reactions.state, room]);
  // purpleume:excerpt end

  // Every two seconds, bring this player back into line if it drifted.
  useEffect(() => {
    const timer = setInterval(() => {
      const el = film.current;
      if (!el || el.readyState < 1) return;
      const seek = correction(el.currentTime, anchored.current, performance.now(), el.duration || Infinity);
      if (seek !== null) el.currentTime = seek;
      if (anchored.current.state.playing && el.paused) el.play().catch(() => setNeedsClick(true));
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  // The microphone: each person chooses to mute it while the film plays, and
  // can hold Talk to speak anyway.
  const [muteWhilePlaying, setMuteWhilePlaying] = useState(false);
  const [holdingTalk, setHoldingTalk] = useState(false);
  const [mutedByChoice, setMutedByChoice] = useState(false);
  const wantMuted = micMuted(playing, muteWhilePlaying, holdingTalk, mutedByChoice);
  useEffect(() => {
    if (!microphone.track || microphone.muted === wantMuted || microphone.pending) return;
    // A mute from the server cannot be lifted here: setMuted(false) rejects.
    microphone.setMuted(wantMuted).catch(() => {});
  }, [microphone, wantMuted]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining the party...</p>;

  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  return (
    <div className="party">
      <section className="screen">
        <video
          ref={film}
          id="film"
          src={session.video}
          preload="auto"
          playsInline
          onLoadedMetadata={(e) => {
            setDuration(e.currentTarget.duration);
            apply(current()); // a late joiner may have the state before the video
          }}
          onTimeUpdate={(e) => {
            if (!seeking.current) setPosition(e.currentTarget.currentTime);
          }}
          onEnded={() => command({ playing: false, position: duration })}
        />
        <div className="floating" aria-hidden>
          {reactions.messages.slice(-8).map((m) => (
            <span key={m.id} className="reaction">
              {(REACTIONS as readonly string[]).includes(m.payload) ? m.payload : ''}
            </span>
          ))}
        </div>
        <p className="controls">
          <button id="play" onClick={() => command({ playing: !playing, position: film.current?.currentTime ?? 0 })}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <input
            id="seek"
            type="range"
            aria-label="Position"
            min={0}
            max={duration || 0}
            step={1}
            value={Math.min(position, duration || 0)}
            // Moving the slider only moves it; letting go sends one seek, not one per step.
            onChange={(e) => {
              seeking.current = true;
              setPosition(Number(e.target.value));
            }}
            onPointerUp={commitSeek}
            onKeyUp={commitSeek}
          />
          <span id="time">
            {fmt(position)} / {fmt(duration)}
          </span>
          {needsClick && <button onClick={() => apply(current())}>Click to play</button>}
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        </p>
        <p className="controls">
          {REACTIONS.map((r) => (
            <button key={r} className="react" onClick={() => reactions.send(r).catch(() => {})} disabled={!reactions.canSend}>
              {r}
            </button>
          ))}
        </p>
      </section>
      <aside className="people">
        <p className="controls">
          <button onClick={() => void disconnect()}>Leave</button>
          <button onClick={() => setMutedByChoice(!mutedByChoice)}>{mutedByChoice ? 'Unmute' : 'Mute'}</button>
          <span role="status" id="status">
            {state === 'reconnecting' ? 'Reconnecting...' : `${participants.length} watching`}
          </span>
        </p>
        <label className="check">
          <input type="checkbox" checked={muteWhilePlaying} onChange={(e) => setMuteWhilePlaying(e.target.checked)} /> Mute my microphone while the film plays
        </label>
        {muteWhilePlaying && playing && (
          <button
            className="talk"
            onPointerDown={() => setHoldingTalk(true)}
            onPointerUp={() => setHoldingTalk(false)}
            onPointerLeave={() => setHoldingTalk(false)}
          >
            Hold to talk
          </button>
        )}
        {microphone.mutedByServer && <p role="alert">Your microphone was muted by the host.</p>}
        <div className="tiles">
          {participants.map((p) => (
            <Tile key={p.identity} participant={p} />
          ))}
        </div>
      </aside>
    </div>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure className="tile" data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">{(p.name ?? '?').slice(0, 1)}</div>}
      <figcaption>
        {p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}
        {p.microphone?.muted ? ' · muted' : ''}
      </figcaption>
    </figure>
  );
});
