import { memo, useEffect, useRef } from 'react';
import {
  type ParticipantState,
  useCamera,
  useMicrophone,
  useParticipants,
  usePlaybackBlocked,
  useRoom,
  VideoTrack,
} from '@purpleume/react';

import { describe } from './describe';

// purpleume:excerpt start
export function Call({ identity }: { identity: string }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();

  // Publish the camera and the microphone once, when the room is joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {}); // the error is also in camera.error
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);
// purpleume:excerpt end

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  const error = camera.error ?? microphone.error;
  return (
    <>
      <p>
        {/* The camera's toggle() unpublishes it, so the camera light goes off. */}
        <button disabled={camera.pending} onClick={() => camera.toggle()}>
          {camera.enabled ? 'Stop camera' : 'Start camera'}
        </button>{' '}
        {/* The microphone's toggle() mutes and unmutes it. Only the server
            can lift a mute it set (for example a host): unmuting fails with
            `forbidden` meanwhile, so show that instead of the button. */}
        {microphone.mutedByServer ? (
          <span className="badge">Microphone muted by the server</span>
        ) : (
          <button disabled={microphone.pending} onClick={() => microphone.toggle()}>
            {microphone.enabled ? 'Mute' : 'Unmute'}
          </button>
        )}{' '}
        {camera.mutedByServer && <span className="badge">Camera muted by the server</span>}{' '}
        <button onClick={() => disconnect()}>Leave</button>{' '}
        {/* Some browsers do not play sound until the user clicks something. */}
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
      </p>
      <p role="status">
        {state === 'reconnecting' ? 'Reconnecting...' : `Joined as ${identity}`}
        {error && ` (${describe(error)})`}
      </p>
      <div className="tiles">
        {participants.map((p) => (
          // identity, not sid: after a long outage the same person has a new sid.
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
    </>
  );
}

// A participant who changed is a new object, so memo draws a tile again only
// when that person changed.
const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  const video = p.camera;
  const showVideo = video !== undefined && !video.muted;
  return (
    <figure className="tile" data-identity={p.identity}>
      {/* VideoTrack blurs or blacks out a video that moderation flagged. */}
      {showVideo ? <VideoTrack track={video} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? `${p.identity} (you)` : p.identity}
        {(!p.microphone || p.microphone.muted) && <span className="badge">Muted</span>}
        {video?.moderation === 'flagged' && (
          <span className="badge flagged">Hidden by moderation{video.flag && `: ${video.flag.category}`}</span>
        )}
        {/* The account's moderation is paused: the video plays without being checked. */}
        {video?.moderation === 'paused' && <span className="badge">Not checked by moderation (paused)</span>}
      </figcaption>
    </figure>
  );
});
