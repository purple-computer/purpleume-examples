import { useEffect, useRef, useState } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, useRoomEvent, VideoTrack } from '@purpleume/react';

import { advice, classify, type Device } from './devices';
import type { Session } from './session';

type Problems = Partial<Record<Device, string>>;

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const [problems, setProblems] = useState<Problems>({});

  // purpleume:excerpt start
  // Publish only what the device check found, once the room is joined. The
  // token allows the same sources, so the server agrees with the page.
  const wanted: Device[] = [...(session.camera ? ['camera' as const] : []), ...(session.microphone ? ['microphone' as const] : [])];
  const capture = { camera, microphone };
  const publish = (device: Device) => {
    setProblems((p) => ({ ...p, [device]: undefined }));
    capture[device].start().catch((err: Error) => {
      // A PurpleumeError: device_permission_denied, device_not_found or
      // device_in_use. Show what to do instead of a blank tile.
      setProblems((p) => ({ ...p, [device]: advice(device, classify(err), err.message) ?? err.message }));
    });
  };
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    for (const d of wanted) publish(d);
  }, [state]);

  // The camera was unplugged, or access was revoked in the middle of the call.
  useRoomEvent('trackEnded', ({ publication, reason }) => {
    const device = publication.source === 'camera' ? 'camera' : 'microphone';
    setProblems((p) => ({ ...p, [device]: reason === 'device_lost' ? `The ${device} went away.` : `The ${device} could not be started again.` }));
  });
  // Something was plugged in: try again what is wanted and not published.
  useRoomEvent('devicesChanged', () => {
    for (const d of wanted) if (!capture[d].track && !capture[d].pending) publish(d);
  });
  // purpleume:excerpt end

  if (state === 'idle' || state === 'connecting') return <p role="status">Connecting...</p>;

  return (
    <section>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        {wanted.map((d) =>
          problems[d] ? (
            <button key={d} onClick={() => publish(d)}>
              Try the {d} again
            </button>
          ) : null,
        )}
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
      </p>
      {(['camera', 'microphone'] as const).map((d) =>
        problems[d] ? (
          <p key={d} role="alert" className="problem" data-device={d}>
            {problems[d]}
          </p>
        ) : null,
      )}
      {wanted.length === 0 && <p className="note">You are watching and listening. Check your devices and join again to take part.</p>}
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
    </section>
  );
}

function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}
        {!p.microphone && <span className="badge">no microphone</span>}
      </figcaption>
    </figure>
  );
}
