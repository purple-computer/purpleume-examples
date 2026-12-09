import { useEffect, useRef } from 'react';
import { useCamera, useMicrophone, usePlaybackBlocked, useRemoteParticipants, useRoom, VideoTrack } from '@purpleume/react';

import { callerGone } from './kiosk-rules';

/**
 * The call on the tablet: the caller fills the screen, the kiosk's own camera
 * sits small in a corner, and the only control is End call. Nothing to mute,
 * nothing to switch.
 */
export function KioskCall({ callerName, onEnd }: { callerName: string; onEnd: () => void }) {
  const { state, disconnect } = useRoom();
  const remotes = useRemoteParticipants();
  const camera = useCamera({ width: 1280, height: 720 });
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();

  const published = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || published.current) return;
    published.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  // The caller hung up: back to the clock, without anyone touching the tablet.
  const callerWasHere = useRef(false);
  if (remotes.length > 0) callerWasHere.current = true;
  const gone = callerGone(remotes.length, callerWasHere.current);
  useEffect(() => {
    if (gone) onEnd();
  }, [gone, onEnd]);

  const caller = remotes[0];
  return (
    <main className="call" id="kiosk-call">
      {caller?.camera && !caller.camera.muted ? (
        <VideoTrack track={caller.camera} className="caller" />
      ) : (
        <div className="caller waiting">{state === 'connected' ? `${callerName}...` : 'Connecting...'}</div>
      )}
      {camera.track && <VideoTrack track={camera.track} className="self" mirror />}
      {state === 'reconnecting' && <p className="banner">Reconnecting...</p>}
      {/* The Answer tap usually allows sound; if the browser still holds it back, one more tap. */}
      {playback.blocked && (
        <button className="big" onClick={() => playback.resume()}>
          Tap for sound
        </button>
      )}
      <button id="end" className="big end" onClick={() => void disconnect().finally(onEnd)}>
        End call
      </button>
    </main>
  );
}
