'use client';

import { useState } from 'react';
import { RoomAudio, RoomProvider, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { AUCTIONEER_IDENTITY, minimumBid, type AuctionState } from '@/lib/auction';

import { describe, getToken, LotPanel, money, useAuction } from './auction';

export function Bidder({ name, identity }: { name: string; identity: string }) {
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');
  if (!joined) {
    return (
      <>
        <p>Registered as {name}.</p>
        <button id="join" onClick={() => (setNote(''), setJoined(true))}>
          Enter the auction
        </button>
        {note && <p role="alert">{note}</p>}
      </>
    );
  }
  return (
    <RoomProvider
      getToken={getToken}
      // The server's announcements arrive as messages.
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
      <Floor me={identity} />
      <RoomAudio />
    </RoomProvider>
  );
}

function Floor({ me }: { me: string }) {
  const { state: connection } = useRoom();
  const participants = useParticipants();
  const playback = usePlaybackBlocked();
  const { state, update } = useAuction();
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const auctioneer = participants.find((p) => p.identity === AUCTIONEER_IDENTITY);
  const lot = state?.lot ?? null;

  async function bid(amount: number) {
    setBusy(true);
    setNote('');
    try {
      const res = await fetch('/api/bid', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amount }) });
      const answer = await res.json().catch(() => ({}));
      if (res.ok) update(answer as AuctionState);
      else if (answer.error === 'outbid') setNote(`Someone bid first. The lowest bid now is ${money(answer.minimum)}.`);
      else setNote(answer.error ?? `The server answered ${res.status}.`);
    } finally {
      setBusy(false);
    }
  }

  if (connection !== 'connected' && connection !== 'reconnecting') return <p role="status">Entering...</p>;
  return (
    <div className="floor">
      <figure className="auctioneer">
        {auctioneer?.camera ? <VideoTrack track={auctioneer.camera} /> : <div className="off">Waiting for the auctioneer</div>}
      </figure>
      {playback.blocked && <button onClick={() => void playback.resume()}>Turn on the sound</button>}
      {connection === 'reconnecting' && <p role="status">Reconnecting...</p>}
      <LotPanel lot={lot} me={me} />
      {lot?.status === 'open' && (
        <div className="bids">
          {/* Disabled while a bid is on its way, so a double click bids once. */}
          <button id="bid" disabled={busy} onClick={() => void bid(minimumBid(lot))}>
            Bid {money(minimumBid(lot))}
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const amount = Number(custom);
              if (Number.isSafeInteger(amount)) void bid(amount);
              setCustom('');
            }}
          >
            <input id="amount" inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))} placeholder="Another amount" aria-label="Amount" />{' '}
            <button disabled={busy || !custom}>Bid</button>
          </form>
        </div>
      )}
      {note && <p id="note" role="alert">{note}</p>}
    </div>
  );
}
