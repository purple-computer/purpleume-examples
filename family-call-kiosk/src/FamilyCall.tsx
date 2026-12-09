import { useEffect, useRef, useState } from 'react';
import { useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { familyApi, type CallState, type FamilyCall as Call } from './api';

/** What the caller sees for each state of the call. */
export const OVER: Partial<Record<CallState, string>> = {
  declined: 'The kiosk said "not now". Try again later.',
  missed: 'Nobody answered.',
  cancelled: 'You hung up.',
  ended: 'The call ended.',
  gone: 'The call ended.',
};

/**
 * The caller joins the room at once and waits there while the kiosk rings,
 * so the call starts the moment it is answered. Their page asks the server
 * how the ringing goes until the kiosk joins.
 */
export function FamilyCall({ call, onOver }: { call: Call; onOver: (why: string) => void }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera({ width: 1280, height: 720 });
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const kiosk = participants.find((p) => p.identity === 'kiosk');
  const me = participants.find((p) => p.isLocal);
  const [ringing, setRinging] = useState(true);

  const published = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || published.current) return;
    published.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  // While it rings: declined, missed or still ringing?
  useEffect(() => {
    if (!ringing) return;
    const timer = setInterval(async () => {
      const s = await familyApi.status(call).catch(() => 'ringing' as const);
      if (OVER[s]) {
        onOver(OVER[s]!);
        void disconnect();
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [ringing, call, onOver, disconnect]);

  // The kiosk joined: the call is on. The kiosk left: the call is over.
  const kioskWasHere = useRef(false);
  useEffect(() => {
    if (kiosk) {
      kioskWasHere.current = true;
      setRinging(false);
    } else if (kioskWasHere.current) {
      onOver(OVER.ended!);
      void disconnect();
    }
  }, [kiosk, onOver, disconnect]);

  async function hangUp() {
    if (ringing) await familyApi.cancel(call).catch(() => {});
    onOver(ringing ? OVER.cancelled! : OVER.ended!);
    await disconnect();
  }

  return (
    <div className="family-call">
      <p role="status" id="status">
        {state === 'reconnecting' ? 'Reconnecting...' : ringing ? 'Ringing the kiosk...' : `On a call with ${kiosk?.name ?? 'the kiosk'}`}
      </p>
      <div className="family-tiles">
        <figure className="tile" data-identity="kiosk">
          {kiosk?.camera && !kiosk.camera.muted ? <VideoTrack track={kiosk.camera} /> : <div className="off">{ringing ? 'Ringing...' : kiosk?.name}</div>}
          <figcaption>{kiosk?.name ?? 'Kiosk'}</figcaption>
        </figure>
        <figure className="tile" data-local>
          {me?.camera ? <VideoTrack track={me.camera} /> : <div className="off">{call.name}</div>}
          <figcaption>{call.name} (you)</figcaption>
        </figure>
      </div>
      <p className="controls">
        <button id="hang-up" onClick={() => void hangUp()}>
          Hang up
        </button>
        <button onClick={() => void microphone.toggle().catch(() => {})}>{microphone.enabled ? 'Mute' : 'Unmute'}</button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
      </p>
    </div>
  );
}
