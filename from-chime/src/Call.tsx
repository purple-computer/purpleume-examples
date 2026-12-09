import { memo, useEffect, useRef } from 'react';
import {
  type ParticipantState,
  type TrackReference,
  useCamera,
  useMicrophone,
  useParticipants,
  usePlaybackBlocked,
  useRoom,
  useScreenShare,
  useTracks,
  VideoTrack,
} from '@purpleume/react';

import { Chat } from './Chat';
import type { Session } from './session';

// Was: <VideoTileGrid /> (or useRemoteVideoTileState with <RemoteVideo tileId>),
// fed by the video tile observer: videoTileDidUpdate gave a tileId, and
// bindVideoElement(tileId, element) put it on the page. Here there are no
// tiles to bind: screen shares come from useTracks, the people from
// useParticipants (was: useRosterState), and <VideoTrack> attaches a track to
// its own <video>.
export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const screens = useTracks({ sources: ['screen'] });
  const participants = useParticipants();
  const camera = useCamera(); // was: useLocalVideo() and toggleVideo()
  const microphone = useMicrophone(); // was: useToggleLocalMute()
  const screen = useScreenShare(); // was: useContentShareControls()
  const playback = usePlaybackBlocked();

  // Was: audioVideo.startAudioInput(device) and startVideoInput(device) before
  // start(), then startLocalVideoTile(). Viewers publish nothing.
  const started = useRef(false);
  useEffect(() => {
    if (session.viewer || state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone, session.viewer]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <div className="call">
      <section>
        <p className="controls">
          {!session.viewer && (
            <>
              <button disabled={microphone.pending} onClick={() => void microphone.toggle().catch(() => {})}>
                {microphone.enabled ? 'Mute' : 'Unmute'}
              </button>
              <button disabled={camera.pending} onClick={() => void camera.toggle().catch(() => {})}>
                {camera.enabled ? 'Stop video' : 'Start video'}
              </button>
              <button disabled={screen.pending} onClick={() => void screen.toggle().catch(() => {})}>
                {screen.enabled ? 'Stop sharing' : 'Share screen'}
              </button>
            </>
          )}
          <button onClick={() => void disconnect()}>Leave</button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span id="status" role="status">
            {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.meeting} as ${session.name}${session.viewer ? ' (watching)' : ''}`}
          </span>
        </p>
        <div className="tiles">
          {screens.map((ref) => (
            <ContentTile key={ref.track.sid} reference={ref} />
          ))}
          {participants.map((p) => (
            <AttendeeTile key={p.identity} participant={p} />
          ))}
        </div>
      </section>
      <Chat />
    </div>
  );
}

// Was: <RemoteVideo tileId> or <LocalVideo />, with the name from the roster
// and useAttendeeStatus(attendeeId) for the muted flag.
const AttendeeTile = memo(function AttendeeTile({ participant: p }: { participant: ParticipantState }) {
  const name = p.name ?? p.identity;
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal || undefined}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">{name}</div>}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {(!p.microphone || p.microphone.muted) && <span className="note"> (muted)</span>}
      </figcaption>
    </figure>
  );
});

// Was: <ContentShare />. In Chime a screen share joined as a second attendee
// ("<attendeeId>#content"); here it is one more track of the same participant.
const ContentTile = memo(function ContentTile({ reference }: { reference: TrackReference }) {
  const name = reference.participant.name ?? reference.participant.identity;
  return (
    <figure className="tile screen" data-local={reference.participant.isLocal || undefined}>
      <VideoTrack track={reference.track} />
      <figcaption>{reference.participant.isLocal ? 'Your screen' : `${name}'s screen`}</figcaption>
    </figure>
  );
});
