import { useEffect, useRef } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { DeviceSettings } from './DeviceSettings';
import { loadChoices, pickDevice } from './preferences';
import type { Session } from './session';

export function Call({ session, speaker, onSpeaker }: { session: Session; speaker: string | undefined; onSpeaker: (id: string) => void }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();

  // Publish once, on the devices chosen in an earlier call when they are
  // still plugged in, otherwise on the browser's defaults.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    void (async () => {
      const saved = loadChoices();
      const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const cam = pickDevice(saved.camera, all.filter((d) => d.kind === 'videoinput'));
      const mic = pickDevice(saved.microphone, all.filter((d) => d.kind === 'audioinput'));
      const spk = pickDevice(saved.speaker, all.filter((d) => d.kind === 'audiooutput'));
      if (spk) onSpeaker(spk);
      camera.start(cam ? { deviceId: cam } : undefined).catch(() => {});
      microphone.start(mic ? { deviceId: mic } : undefined).catch(() => {});
    })();
  }, [state, camera, microphone, onSpeaker]);

  if (state === 'idle' || state === 'connecting') return <p role="status">Connecting...</p>;

  return (
    <div className="call">
      <section>
        <p className="controls">
          <button onClick={() => void disconnect()}>Leave</button>
          <button onClick={() => void microphone.toggle().catch(() => {})} disabled={!microphone.track}>
            {microphone.muted ? 'Unmute' : 'Mute'}
          </button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
        </p>
        <div className="tiles">
          {participants.map((p) => (
            <Tile key={p.identity} participant={p} />
          ))}
        </div>
      </section>
      <DeviceSettings speaker={speaker} onSpeaker={onSpeaker} />
    </div>
  );
}

function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}
        {p.microphone?.muted && <span className="badge">muted</span>}
      </figcaption>
    </figure>
  );
}
