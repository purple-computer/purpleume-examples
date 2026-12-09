import { useCamera, useMicrophone } from '@purpleume/react';

import { describe } from './describe';

// purpleume:excerpt start
// Your own microphone and camera. The labels come from the track's state in
// the hooks, not from the click, so they stay right when the server mutes you.
export function ControlBar({ onLeave }: { onLeave: () => void }) {
  const microphone = useMicrophone();
  const camera = useCamera();
  const error = microphone.error ?? camera.error;

  return (
    <div className="controls">
      {/* A mute from the server holds until the room closes, and only the server
          can lift it: setMuted(false) would fail with `forbidden`. */}
      {microphone.mutedByServer ? (
        <span className="badge held">Microphone muted by the host</span>
      ) : (
        // The microphone's toggle() mutes and unmutes: the track stays
        // published, so unmuting is immediate.
        <button disabled={microphone.pending || !microphone.track} onClick={() => microphone.toggle().catch(() => {})}>
          {microphone.muted ? 'Unmute' : 'Mute'}
        </button>
      )}
      {camera.mutedByServer ? (
        <span className="badge held">Camera turned off by the host</span>
      ) : (
        // setMuted keeps the camera published and sends nothing, so the
        // others get trackMuted and show your avatar. (The camera's toggle()
        // unpublishes instead, which also turns the camera light off.)
        <button disabled={camera.pending || !camera.track} onClick={() => camera.setMuted(!camera.muted).catch(() => {})}>
          {camera.muted ? 'Start video' : 'Stop video'}
        </button>
      )}
      <button onClick={onLeave}>Leave</button>
      {error && <span role="alert">{describe(error)}</span>}
    </div>
  );
}
// purpleume:excerpt end
