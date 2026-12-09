import { useEffect, useRef } from 'react';
import { useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import type { Session } from './session';
import { Whiteboard } from './Whiteboard';

export function Lesson({ session, studentLink }: { session: Session; studentLink: string }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera({ width: 640, height: 360 });
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();

  // Publish the camera and the microphone once, when the lesson is joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining the lesson...</p>;

  return (
    <div className="lesson">
      <section className="people">
        {participants.map((p) => (
          <figure key={p.identity} className="tile" data-identity={p.identity}>
            {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
            <figcaption>
              {p.name ?? p.identity} {p.isLocal ? '(you)' : ''} · {p.identity.startsWith('tutor-') ? 'tutor' : 'student'}
            </figcaption>
          </figure>
        ))}
        <p className="controls">
          <button onClick={() => void disconnect()}>Leave</button>
          <button onClick={() => void microphone.toggle()}>{microphone.enabled ? 'Mute' : 'Unmute'}</button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        </p>
        <p role="status" id="status">
          {state === 'reconnecting' ? 'Reconnecting: the board is read-only' : `In the lesson as the ${session.role}`}
        </p>
        {studentLink && (
          <p className="small">
            Student link: <input readOnly value={studentLink} onFocus={(e) => e.currentTarget.select()} />
          </p>
        )}
      </section>
      <Whiteboard session={session} readOnly={state !== 'connected'} />
    </div>
  );
}
