'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName } from '@purpleume/rtc';

import { Media } from './media';

type Phase = 'idle' | 'searching' | 'connecting' | 'talking' | 'stopped';
type Me = { nickname: string; colour: string };

// The room object changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'playbackBlocked'];

/** How long to wait for the stranger to join the room before moving on. */
const PEER_TIMEOUT_MS = 15_000;
/** How long the stranger may stay away (their network dropped) before we move on. */
const RETURN_TIMEOUT_MS = 20_000;

const post = (path: string) => fetch(path, { method: 'POST' });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// With getToken, the SDK can fetch a new token when it has to reconnect.
async function getToken(): Promise<string> {
  const res = await post('/api/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

export function Voice() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [away, setAway] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  // Every search, call and stop gets a new number. Work started for an older
  // number stops as soon as it notices.
  const generation = useRef(0);
  const current = useRef<Room | null>(null);

  async function hangUp(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    setAway(false);
    // disconnect() tells the server at once, so the stranger hears us leave.
    if (r) await r.disconnect();
    await post('/api/leave');
  }

  async function search(gen: number, why: string): Promise<void> {
    setNote(why);
    setPhase('searching');
    while (gen === generation.current) {
      const res = await post('/api/match');
      if (gen !== generation.current) return;
      const body = await res.json().catch(() => ({}));
      if (res.status === 403) return stopWith('You cannot be matched right now: you were reported.');
      if (res.status === 429) {
        await sleep(5000);
        continue;
      }
      if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
      if (body.status === 'matched') return connect(gen, body.token, { nickname: body.nickname, colour: body.colour });
      await sleep(1000);
    }
  }

  async function connect(gen: number, token: string, mine: Me): Promise<void> {
    setPhase('connecting');
    setMe(mine);
    let r: Room;
    try {
      r = await Room.connect(token, { getToken });
    } catch (err) {
      if (gen !== generation.current) return;
      return next(`Could not connect: ${message(err)}`);
    }
    if (gen !== generation.current) {
      await r.disconnect();
      return;
    }
    current.current = r;
    setRoom(r);

    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('participantJoined', () => {
      setAway(false);
      setPhase('talking');
    });
    r.on('participantLeft', ({ reason }) => {
      if (gen !== generation.current) return;
      // Their network dropped: wait a little for them to come back.
      if (reason === 'timeout' || reason === 'reconnect') {
        setAway(true);
        refresh();
        void sleep(RETURN_TIMEOUT_MS).then(() => {
          if (gen === generation.current && r.remoteParticipants.size === 0) void next('The stranger did not come back.');
        });
        return;
      }
      void next(reason === 'kicked' || reason === 'banned' ? 'The stranger was removed.' : 'The stranger left.');
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation.current) return;
      // Removed by the server: reported.
      if (reason === 'kicked') return stopWith(`You were removed from the call${error?.reason ? ` (${error.reason})` : ''}.`);
      void next(`The call ended: ${reason}.`);
    });

    setPhase(r.remoteParticipants.size > 0 ? 'talking' : 'connecting');
    try {
      // The microphone only: the token allows nothing else, and the room is
      // an audio room, so publishCamera() would be refused.
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen !== generation.current) return;
      return stopWith(`Microphone: ${message(err)}`);
    }

    // The stranger may have closed the page just after the match.
    await sleep(PEER_TIMEOUT_MS);
    if (gen === generation.current && r.remoteParticipants.size === 0) void next('The stranger did not connect.');
  }

  async function next(why: string): Promise<void> {
    const gen = ++generation.current;
    await hangUp();
    if (gen === generation.current) void search(gen, why);
  }

  async function stopWith(why: string): Promise<void> {
    ++generation.current;
    await hangUp();
    setNote(why);
    setPhase('stopped');
  }

  async function report(): Promise<void> {
    const res = await post('/api/report');
    await next(res.ok ? 'Thank you. The stranger you reported was removed.' : 'The report did not go through.');
  }

  async function toggleMute(): Promise<void> {
    const r = current.current;
    const mic = r?.localParticipant.getPublication('microphone');
    if (r && mic) await r.localParticipant.setMuted('microphone', !mic.muted);
    refresh();
  }

  // Leaving the page leaves the call and the queue.
  useEffect(() => {
    const leave = () => navigator.sendBeacon('/api/leave');
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      ++generation.current;
      void current.current?.disconnect();
    };
  }, []);

  const stranger = room ? [...room.remoteParticipants.values()][0] : undefined;
  const inCall = phase === 'connecting' || phase === 'talking';
  const muted = room?.localParticipant.getPublication('microphone')?.muted ?? false;

  return (
    <>
      <p role="status" id="status" className="status">
        {phase === 'idle' && 'Press Talk to be matched with a stranger.'}
        {phase === 'searching' && 'Looking for someone...'}
        {phase === 'connecting' && 'Connecting...'}
        {phase === 'talking' && 'Connected. Say hello.'}
        {phase === 'stopped' && 'Stopped.'}
        {note && <span className="note"> {note}</span>}
      </p>
      {room?.state === 'reconnecting' && <p className="banner">Your connection dropped. Reconnecting...</p>}
      {away && <p className="banner">The stranger&apos;s connection dropped. Waiting for them to come back...</p>}

      <div className="controls">
        {(phase === 'idle' || phase === 'stopped') && (
          // The click is also what lets the browser play the stranger's voice.
          <button id="talk" onClick={() => void search(++generation.current, '')}>
            Talk
          </button>
        )}
        {inCall && (
          <button id="mute" onClick={() => void toggleMute()}>
            {muted ? 'Unmute' : 'Mute'}
          </button>
        )}
        {inCall && (
          <button id="next" onClick={() => void next('You skipped.')}>
            Next
          </button>
        )}
        {phase === 'talking' && stranger && (
          <button id="report" onClick={() => void report()}>
            Report
          </button>
        )}
        {(phase === 'searching' || inCall) && <button onClick={() => void stopWith('')}>Stop</button>}
        {room && room.playbackBlockedElements.length > 0 && <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>}
      </div>

      {room && (
        <div className="people">
          <Person participant={stranger} fallback="Waiting for the stranger" />
          <Person participant={room.localParticipant} fallback="" label={me ? `${me.nickname} (you)` : 'You'} colour={me?.colour} />
        </div>
      )}
    </>
  );
}

function Person({ participant, fallback, label, colour }: { participant: LocalParticipant | RemoteParticipant | undefined; fallback: string; label?: string; colour?: string }) {
  const microphone = participant?.getPublication('microphone');
  const speaking = useSpeaking(microphone?.track && !microphone.muted ? microphone.track.mediaStreamTrack : undefined);
  if (!participant) return <figure className="person empty">{fallback}</figure>;
  const theirs = participant.metadata ? (JSON.parse(participant.metadata) as { colour?: string }).colour : undefined;
  return (
    <figure className={`person${speaking ? ' speaking' : ''}`} data-identity={participant.identity} data-speaking={speaking} style={{ borderColor: colour ?? theirs }}>
      <span className="dot" style={{ background: colour ?? theirs }} />
      <figcaption>
        {label ?? participant.name}
        {microphone?.muted && ' (muted)'}
      </figcaption>
      {/* You do not hear yourself. */}
      {!participant.isLocal && microphone?.track && <Media track={microphone.track} />}
    </figure>
  );
}

/** True while the track's level is above a small threshold: a talking indicator. */
function useSpeaking(track: MediaStreamTrack | undefined): boolean {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    if (!track) return setSpeaking(false);
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(new MediaStream([track])).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
      setSpeaking(rms > 0.02);
    }, 150);
    return () => {
      clearInterval(timer);
      void context.close();
    };
  }, [track]);
  return speaking;
}

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}
