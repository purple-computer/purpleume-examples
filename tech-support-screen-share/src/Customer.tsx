import { useEffect, useMemo, useRef, useState } from 'react';
import { useMessages, useMicrophone, useRoom, useScreenShare, VideoTrack } from '@purpleume/react';

import { describe } from './describe';
import { decodePointer, POINTER_MS, POINTER_TOPIC } from './pointer';
import type { Session } from './session';

// The customer's page: the microphone on by itself, a screen share started
// by a click, a banner with Stop sharing while it runs, and the agent's
// pointer drawn on the customer's own preview of what they share.
export function Customer({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const pointers = useMessages(POINTER_TOPIC);
  const [problem, setProblem] = useState('');
  const [ratio, setRatio] = useState(16 / 9);
  const [marker, setMarker] = useState<{ x: number; y: number } | null>(null);

  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    microphone.start().catch((err: Error) => setProblem(describe(err)));
  }, [state, microphone]);

  // The agent's latest pointer. Only agents' messages count.
  const latest = useMemo(() => {
    const m = pointers.messages.at(-1);
    return m ? decodePointer(m.payload, m.from) : null;
  }, [pointers.messages]);
  useEffect(() => {
    if (!latest) return;
    setMarker(latest);
    const t = setTimeout(() => setMarker(null), POINTER_MS);
    return () => clearTimeout(t);
  }, [latest]);

  // Called from the click: browsers open the screen picker only then.
  async function share() {
    setProblem('');
    try {
      const publication = await screen.start({ contentHint: 'detail' });
      const { width, height } = publication.track.mediaStreamTrack.getSettings();
      if (width && height) setRatio(width / height);
    } catch (err) {
      setProblem(describe(err as Error));
    }
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <div className="customer">
      <p className="controls">
        <span role="status" id="status">
          {state === 'reconnecting' ? 'Reconnecting...' : `Ticket ${session.ticket}: ${session.agentName} is with you`}
        </span>
        <button onClick={() => void microphone.toggle()}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
        <button onClick={() => void disconnect()}>End the session</button>
      </p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {screen.enabled && screen.track ? (
        <>
          <p className="banner" role="status" id="sharing">
            You are sharing your screen with {session.agentName}. They can see it but cannot click or type on it.{' '}
            <button id="stop" onClick={() => void screen.stop()}>
              Stop sharing
            </button>
          </p>
          <p className="note">What {session.agentName} sees. Their pointer appears here.</p>
          <div className="preview" style={{ aspectRatio: String(ratio) }}>
            <VideoTrack track={screen.track} />
            {marker && <span className="marker" id="marker" style={{ left: `${marker.x * 100}%`, top: `${marker.y * 100}%` }} />}
          </div>
        </>
      ) : (
        <section className="start-share">
          <p>When you are ready, share the window that has the problem. A single window keeps the rest of your screen private.</p>
          <button id="share" onClick={() => void share()} disabled={screen.pending}>
            Share a window
          </button>
        </section>
      )}
    </div>
  );
}
