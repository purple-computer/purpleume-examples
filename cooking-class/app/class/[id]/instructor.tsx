'use client';

import QRCode from 'qrcode';
import { useEffect, useMemo, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useParticipants, useRoom, useRoomEvent } from '@purpleume/react';

import { COUNTER, INSTRUCTOR, parseRecipe, raisedHands, sendWithRetry, stepMessage, TOPIC } from '@/lib/kitchen';

import { post } from '../../post';
import { Tile } from './tile';

const SAMPLE_RECIPE = 'Wash and dry the basil\nToast the pine nuts in a dry pan\nPound garlic and salt in the mortar\nAdd basil and pine nuts, pound to a paste\nStir in the cheese and olive oil';

export function Instructor({ id }: { id: string }) {
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('');
  const getToken = useMemo(() => async () => (await post<{ token: string }>(`/api/classes/${id}/token`, { role: 'instructor' })).token, [id]);
  return (
    <div className="layout">
      <div>
        {joined ? (
          <RoomProvider getToken={getToken} options={{ messages: true }} onError={(e) => (setJoined(false), setStatus(e.message))} onDisconnected={(r) => (setJoined(false), setStatus(`Left: ${r}`))}>
            <Console />
            <RoomAudio />
          </RoomProvider>
        ) : (
          <section>
            <p>Join from the laptop that faces you: it sends your face and your voice. The counter view comes from a second device.</p>
            <button id="join" onClick={() => setJoined(true)}>
              Start the class
            </button>
            <p role="status" id="status">
              {status}
            </p>
          </section>
        )}
      </div>
      <aside>
        <CounterPanel id={id} />
      </aside>
    </div>
  );
}

function CounterPanel({ id }: { id: string }) {
  const [link, setLink] = useState('');
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  async function make() {
    try {
      const { counterLink } = await post<{ counterLink: string }>(`/api/classes/${id}/counter`, {});
      const url = `${location.origin}${counterLink}`;
      setLink(url);
      setQr(await QRCode.toDataURL(url, { margin: 1, width: 384 }));
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <section className="panel" id="counter-panel">
      <h2>Counter camera</h2>
      <p>Put a tablet, a phone or a second computer above the counter and open this code with it. It joins as a second camera, without sound.</p>
      <button id="counter-code" onClick={make}>
        Show the code
      </button>
      {error && <p role="alert">{error}</p>}
      {qr && (
        <>
          <img className="qr" src={qr} alt="QR code for the counter device" />
          <p className="link" id="counter-link">
            {link}
          </p>
        </>
      )}
    </section>
  );
}

function Console() {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const hands = useMessages(TOPIC.hand);
  const questions = useMessages(TOPIC.question);
  const steps = useMessages(TOPIC.step);
  const [recipe, setRecipe] = useState(SAMPLE_RECIPE);
  const [current, setCurrent] = useState(-1);
  const [error, setError] = useState('');
  const started = useRef(false);
  const list = parseRecipe(recipe);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  // Send a step to everyone, or to one student who asks for it: messages are
  // not stored, so a student who comes in late asks for the current step
  // once their messages are open.
  const currentRef = useRef({ list, current });
  currentRef.current = { list, current };
  async function sendStep(index: number, to?: string) {
    const now = currentRef.current;
    if (index < 0 || now.list.length === 0) return;
    try {
      await sendWithRetry(() => steps.send(stepMessage(now.list, index), to ? { to: [to] } : undefined));
      setError('');
    } catch (err) {
      setError(`Step not sent: ${(err as Error).message}`);
    }
  }
  useRoomEvent('message', (m) => {
    if (m.topic === TOPIC.sync && m.from) void sendStep(currentRef.current.current, m.from.identity);
  });
  function go(index: number) {
    setCurrent(index);
    void sendStep(index);
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  const present = new Set(participants.map((p) => p.identity));
  const nameOf = (identity: string) => participants.find((p) => p.identity === identity)?.name ?? identity;
  const up = raisedHands(
    hands.messages.flatMap((m) => (m.from ? [{ identity: m.from.identity, payload: m.payload }] : [])),
    present,
  );
  const students = participants.filter((p) => p.identity.startsWith('student-'));
  return (
    <section>
      <p className="controls">
        <button id="leave" onClick={() => void disconnect()}>
          End for me
        </button>
        <button onClick={() => void microphone.toggle()}>{microphone.enabled ? 'Mute' : 'Unmute'}</button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
        <span id="student-count">{students.length} student(s)</span>
        {state === 'reconnecting' && <span>Reconnecting...</span>}
      </p>
      <div className="views">
        <Tile p={participants.find((p) => p.identity === COUNTER)} size="large" label="Counter view (what students see large)" />
        <Tile p={participants.find((p) => p.identity === INSTRUCTOR)} size="small" label="Your face" />
      </div>
      <section className="panel">
        <h2>Recipe</h2>
        <textarea id="recipe" rows={6} value={recipe} onChange={(e) => setRecipe(e.target.value)} />
        <p className="controls">
          <button id="prev-step" disabled={current <= 0} onClick={() => go(current - 1)}>
            Previous step
          </button>
          <button id="next-step" disabled={current >= list.length - 1} onClick={() => go(current + 1)}>
            {current < 0 ? 'Send the first step' : 'Next step'}
          </button>
          <span id="current-step">{current >= 0 ? `Step ${current + 1} of ${list.length}: ${list[current]}` : 'No step sent yet'}</span>
        </p>
        {error && <p role="alert">{error}</p>}
      </section>
      <section className="panel" id="hands">
        <h2>Raised hands</h2>
        {up.length ? (
          <ul className="list">
            {up.map((identity) => (
              <li key={identity}>{nameOf(identity)}</li>
            ))}
          </ul>
        ) : (
          <p>None</p>
        )}
      </section>
      <section className="panel" id="questions">
        <h2>Questions</h2>
        {questions.messages.length ? (
          <ul className="list">
            {questions.messages.map((m) => (
              <li key={m.id}>
                <b>{m.from ? nameOf(m.from.identity) : 'server'}:</b> {m.payload}
              </li>
            ))}
          </ul>
        ) : (
          <p>None yet</p>
        )}
      </section>
    </section>
  );
}
