'use client';

import { useEffect, useReducer, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';

import { Media } from '../media';
import { Passcode } from './passcode';

async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

// /venue: a phone or laptop at a small ceremony sends its camera and
// microphone. For a camera and the sound desk, use OBS (npm run stream-key).
export default function Venue() {
  const [signedIn, setSignedIn] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState('');
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  async function goLive() {
    setStatus('Connecting...');
    try {
      const r = await Room.connect(await getToken(), { getToken });
      r.on('disconnected', ({ reason }) => {
        setRoom(null);
        setStatus(reason === 'client_initiated' ? 'Stopped.' : `The stream stopped: ${reason}.`);
      });
      r.on('trackPublished', refresh);
      setRoom(r);
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      setStatus('Live.');
      refresh();
    } catch (err) {
      setStatus(`Could not go live: ${err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err)}`);
    }
  }

  useEffect(() => () => void room?.disconnect(), [room]);

  const preview = room?.localParticipant.getPublication('camera')?.track;
  return (
    <main>
      <h1>Venue camera</h1>
      {!signedIn ? (
        <Passcode onSignedIn={() => setSignedIn(true)} />
      ) : (
        <>
          <div className="controls">
            {room ? (
              <button id="stop" onClick={() => room.disconnect()}>
                Stop
              </button>
            ) : (
              <button id="live" onClick={goLive}>
                Go live
              </button>
            )}
          </div>
          <p className="note" role="status">
            {status}
          </p>
          <section className="ceremony">{preview ? <Media track={preview} /> : <div className="waiting" />}</section>
        </>
      )}
    </main>
  );
}
