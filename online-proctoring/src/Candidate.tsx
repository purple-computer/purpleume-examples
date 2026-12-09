import { useEffect, useMemo, useRef, useState } from 'react';
import { useCamera, useMessages, useMicrophone, useRoom, useScreenShare, VideoTrack } from '@purpleume/react';

import { describe } from './describe';
import { decodeWarning, surfaceProblem, WARNING_TOPIC } from './exam';
import { startExam, type Question, type Session } from './session';

// The candidate's page: the check before the exam (camera, microphone, the
// entire screen), then the questions. The token lets the candidate send
// those three and receive nothing, so other candidates are never seen.
export function Candidate({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const warnings = useMessages(WARNING_TOPIC);
  const [problem, setProblem] = useState('');
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const [starting, setStarting] = useState(false);

  // The camera and the microphone start by themselves once in the room.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setProblem(describe(err)));
    microphone.start().catch((err: Error) => setProblem(describe(err)));
  }, [state, camera, microphone]);

  // The latest warning from the proctor. Only their messages count.
  const warning = useMemo(() => {
    for (let i = warnings.messages.length - 1; i >= 0; i--) {
      const m = warnings.messages[i];
      const text = decodeWarning(m.payload, m.from);
      if (text) return text;
    }
    return null;
  }, [warnings.messages]);

  // Called from the click: browsers open the screen picker only then.
  async function shareScreen() {
    setProblem('');
    try {
      const publication = await screen.start({ contentHint: 'detail' });
      const why = surfaceProblem(publication.track.mediaStreamTrack.getSettings());
      if (why) {
        await screen.stop();
        setProblem(why);
      }
    } catch (err) {
      setProblem(describe(err as Error));
    }
  }

  async function begin() {
    setProblem('');
    setStarting(true);
    try {
      setQuestions(await startExam(session));
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setStarting(false);
    }
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  const ready = camera.enabled && microphone.enabled && screen.enabled;

  return (
    <div className="candidate">
      <p className="controls">
        <span id="status" role="status">
          {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.exam} as ${session.name}`}
        </span>
        <button onClick={() => void disconnect()}>Leave the exam</button>
      </p>
      {warning && (
        <p className="banner" role="alert" id="warning">
          Proctor: {warning}
        </p>
      )}
      {problem && (
        <p className="problem" role="alert" id="problem">
          {problem}
        </p>
      )}

      {/* The screen share ended (the browser's Stop sharing button, or the
          shared screen went away): the questions hide until it is back. */}
      {questions && !screen.enabled ? (
        <section className="paused" id="paused">
          <h2>Your screen is no longer shared</h2>
          <p>The proctor has been told. Share your entire screen again to go on.</p>
          <button onClick={() => void shareScreen()} disabled={screen.pending}>
            Share entire screen
          </button>
        </section>
      ) : questions ? (
        <section className="questions" id="questions">
          <h2>Questions</h2>
          <ol>
            {questions.map((q) => (
              <li key={q.id}>
                <p>{q.text}</p>
                {q.choices.map((c) => (
                  <label key={c} className="check">
                    <input type="radio" name={q.id} value={c} /> {c}
                  </label>
                ))}
              </li>
            ))}
          </ol>
        </section>
      ) : (
        <section className="check-list">
          <h2>Before you start</h2>
          <ul>
            <li data-ok={camera.enabled}>Camera: {camera.enabled ? 'on' : 'off'}</li>
            <li data-ok={microphone.enabled}>Microphone: {microphone.enabled ? 'on' : 'off'}</li>
            <li data-ok={screen.enabled}>
              Entire screen: {screen.enabled ? 'shared' : 'not shared'}{' '}
              {!screen.enabled && (
                <button id="share" onClick={() => void shareScreen()} disabled={screen.pending}>
                  Share entire screen
                </button>
              )}
            </li>
          </ul>
          <button id="start" disabled={!ready || starting} onClick={() => void begin()}>
            Start the exam
          </button>
        </section>
      )}

      <div className="self">
        {camera.track && <VideoTrack track={camera.track} mirror />}
        <span className="note">The proctor sees your camera and your screen.</span>
      </div>
    </div>
  );
}
