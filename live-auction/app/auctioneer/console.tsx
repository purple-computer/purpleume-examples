'use client';

import { useEffect, useRef, useState } from 'react';
import { RoomProvider, useCamera, useMicrophone, useParticipants, useRoom, VideoTrack } from '@purpleume/react';

import type { AuctionState } from '@/lib/auction';

import { describe, getToken, LotPanel, useAuction } from '../auction';

export function Console() {
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');
  if (!joined) {
    return (
      <>
        <button id="join" onClick={() => (setNote(''), setJoined(true))}>
          Go live
        </button>
        {note && <p role="alert">{note}</p>}
      </>
    );
  }
  return (
    <RoomProvider
      getToken={getToken}
      options={{ messages: true }}
      onError={(err) => {
        setJoined(false);
        setNote(describe(err));
      }}
      onDisconnected={(reason, err) => {
        setJoined(false);
        setNote(reason === 'client_initiated' ? '' : err ? describe(err) : `Disconnected: ${reason}.`);
      }}
    >
      <Stage />
    </RoomProvider>
  );
}

function Stage() {
  const { state: connection, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const { state, update } = useAuction();
  const [item, setItem] = useState('');
  const [startPrice, setStartPrice] = useState('100');
  const [increment, setIncrement] = useState('10');
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (connection !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [connection, camera, microphone]);

  async function post(path: string, body?: unknown) {
    setNote('');
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const answer = await res.json().catch(() => ({}));
    if (res.ok) update(answer as AuctionState);
    else setNote(answer.error ?? `The server answered ${res.status}.`);
  }

  if (connection !== 'connected' && connection !== 'reconnecting') return <p role="status">Going live...</p>;
  const me = participants.find((p) => p.isLocal);
  const lot = state?.lot ?? null;
  return (
    <div className="floor">
      <figure className="auctioneer">{me?.camera ? <VideoTrack track={me.camera} mirror /> : <div className="off">Camera off</div>}</figure>
      <p className="muted">
        {participants.length - 1} watching. <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>{' '}
        <button onClick={() => void disconnect()}>Leave</button>
      </p>
      <LotPanel lot={lot} />
      {lot?.status === 'open' ? (
        <button id="close" onClick={() => void post('/api/auctioneer/close')}>
          {lot.high ? 'Sold!' : 'Close without a sale'}
        </button>
      ) : (
        <form
          aria-label="Next lot"
          onSubmit={(e) => {
            e.preventDefault();
            void post('/api/auctioneer/lot', { item, startPrice: Number(startPrice), increment: Number(increment) });
          }}
        >
          <label>
            Next lot <input id="lot-item" value={item} onChange={(e) => setItem(e.target.value)} maxLength={120} required />
          </label>
          <label>
            Starting price <input id="lot-start" inputMode="numeric" value={startPrice} onChange={(e) => setStartPrice(e.target.value.replace(/\D/g, ''))} required />
          </label>
          <label>
            Increment <input id="lot-increment" inputMode="numeric" value={increment} onChange={(e) => setIncrement(e.target.value.replace(/\D/g, ''))} required />
          </label>
          <button id="open">Open bidding</button>
        </form>
      )}
      {note && <p role="alert">{note}</p>}
    </div>
  );
}
