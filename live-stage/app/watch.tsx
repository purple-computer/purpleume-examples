'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { Room } from '@purpleume/rtc';

import { StageGrid, message, onStage, post, sleep, spendingLimit, watchRoom } from './stage-view';

type Phase = 'idle' | 'connecting' | 'watching' | 'stopped';
/** Where the server says this viewer is. */
type Place = 'audience' | 'raised' | 'stage';

// With getToken, the SDK can fetch a new token when it has to reconnect. The
// server answers with a token for where the viewer is now.
async function getToken(): Promise<string> {
  const res = await post('/api/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

const SPENDING_LIMIT_NOTE = 'The stream is not available right now: this site reached its monthly spending limit. Try again later.';

export function Watch() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [place, setPlace] = useState<Place>('audience');
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  // Every connection gets a new number. Work started for an older number
  // stops as soon as it notices.
  const generation = useRef(0);
  const current = useRef<Room | null>(null);
  const placeRef = useRef<Place>('audience');

  function moveTo(p: Place) {
    placeRef.current = p;
    setPlace(p);
  }

  async function hangUp(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    if (r) await r.disconnect();
  }

  async function join(): Promise<void> {
    const gen = ++generation.current;
    setPhase('connecting');
    setNote('');
    const res = await post('/api/join', { name });
    const body = await res.json().catch(() => ({}));
    if (gen !== generation.current) return;
    if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
    await connect(gen, body.token, body.state);
  }

  /** Leaves the room and joins again with a token for where the viewer is now. */
  async function rejoin(why: string): Promise<void> {
    const gen = ++generation.current;
    setNote(why);
    setPhase('connecting');
    await hangUp();
    const res = await post('/api/token');
    const body = await res.json().catch(() => ({}));
    if (gen !== generation.current) return;
    if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
    await connect(gen, body.token, body.state);
  }

  async function connect(gen: number, token: string, state: Place): Promise<void> {
    let r: Room;
    try {
      r = await Room.connect(token, { getToken });
    } catch (err) {
      if (gen !== generation.current) return;
      if (spendingLimit(err)) return stopWith(SPENDING_LIMIT_NOTE);
      return stopWith(`Could not connect: ${message(err)}`);
    }
    if (gen !== generation.current) {
      await r.disconnect();
      return;
    }
    current.current = r;
    setRoom(r);
    moveTo(state);
    watchRoom(r, refresh);
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation.current) return;
      // The room was closed because the purpleUMe account reached its
      // spending limit. It is not the host sending a guest back.
      if (spendingLimit(error)) return void stopWith(SPENDING_LIMIT_NOTE);
      if (reason === 'kicked' && placeRef.current === 'stage') {
        // Moderation removed this guest: off the stage, then watch again.
        if (error?.reason === 'moderation') {
          void post('/api/leave-stage').then(() => rejoin('Your video was flagged by moderation, so you are back in the audience.'));
          return;
        }
        // The host sent this guest back. The server has already moved them to
        // the audience, so the next token is view-only.
        void rejoin('The host sent you back to the audience.');
        return;
      }
      void stopWith(`Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}.`);
    });
    setPhase('watching');

    if (state === 'stage') {
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
        setNote('You are on stage.');
      } catch (err) {
        if (gen !== generation.current) return;
        setNote(`Camera or microphone: ${message(err)}. Leave the stage and try again.`);
      }
    }
  }

  async function stopWith(why: string): Promise<void> {
    ++generation.current;
    await hangUp();
    setNote(why);
    setPhase('stopped');
  }

  async function raiseHand(raised: boolean): Promise<void> {
    const res = await post('/api/hand', { raised });
    const body = await res.json().catch(() => ({}));
    if (res.ok) moveTo(body.state);
    else setNote(body.error ?? 'That did not work.');
  }

  async function leaveStage(): Promise<void> {
    const gen = ++generation.current;
    await hangUp();
    await post('/api/leave-stage');
    if (gen === generation.current) await rejoin('You left the stage.');
  }

  // While the hand is up or the viewer is on stage, ask where they are every
  // 2 seconds. When the host brings them on stage, join again with a token that
  // can publish.
  useEffect(() => {
    if (phase !== 'watching' || place === 'audience') return;
    let stop = false;
    void (async () => {
      while (!stop) {
        await sleep(2000);
        if (stop) return;
        const res = await post('/api/me').catch(() => null);
        if (stop || !res?.ok) continue;
        const { state } = (await res.json()) as { state: Place };
        if (stop) return;
        if (state === 'stage' && placeRef.current === 'raised') {
          void rejoin('The host brought you on stage.');
          return;
        }
        // On stage, the removal (the `disconnected` event) moves the page.
        if (state !== 'stage' && placeRef.current === 'raised') moveTo(state);
      }
    })();
    return () => {
      stop = true;
    };
  }, [phase, place]);

  // Leaving the page leaves the room and turns the camera off.
  useEffect(() => {
    return () => {
      ++generation.current;
      void current.current?.disconnect();
    };
  }, []);

  if (phase === 'idle' || phase === 'stopped') {
    return (
      <form
        className="join"
        onSubmit={(e) => {
          e.preventDefault();
          void join();
        }}
      >
        {note && <p role="status">{note}</p>}
        <label>
          Your name, shown if you go on stage{' '}
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Guest" />
        </label>{' '}
        <button>Watch</button>
      </form>
    );
  }

  const people = room ? onStage(room, ['host', 'studio']) : [];

  return (
    <>
      <p role="status" className="status">
        {phase === 'connecting' && 'Connecting...'}
        {phase === 'watching' && room?.state === 'reconnecting' && 'Reconnecting...'}
        {phase === 'watching' && room?.state !== 'reconnecting' && place === 'raised' && 'Your hand is up. The host can bring you on stage.'}
        {note && <span className="note"> {note}</span>}
      </p>

      <div className="controls">
        {phase === 'watching' && place === 'audience' && <button onClick={() => void raiseHand(true)}>Raise hand</button>}
        {phase === 'watching' && place === 'raised' && <button onClick={() => void raiseHand(false)}>Lower hand</button>}
        {phase === 'watching' && place === 'stage' && <button onClick={() => void leaveStage()}>Leave the stage</button>}
        {room && room.playbackBlockedElements.length > 0 && (
          // Some browsers do not play sound until the user clicks something.
          <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>
        )}
      </div>

      {room && <StageGrid room={room} people={people} empty="Waiting for the host to go live." />}
    </>
  );
}
