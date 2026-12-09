'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider, useMessages, useParticipants, usePlaybackBlocked, useRoom } from '@purpleume/react';

import { cleanQuestion, parseStep, sendWithRetry, studentLayout, TOPIC } from '@/lib/kitchen';

import { post } from '../../post';
import { Tile } from './tile';

export function Student({ id, name }: { id: string; name: string | null }) {
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('');
  const getToken = useMemo(() => async () => (await post<{ token: string }>(`/api/classes/${id}/token`, { role: 'student' })).token, [id]);
  if (!name) return <NameForm id={id} />;
  if (joined) {
    return (
      <RoomProvider getToken={getToken} options={{ messages: true }} onError={(e) => (setJoined(false), setStatus(e.message))} onDisconnected={(r) => (setJoined(false), setStatus(r === 'client_initiated' ? 'You left the class.' : `The class ended for you: ${r}`))}>
        <Watch />
        <RoomAudio />
      </RoomProvider>
    );
  }
  return (
    <section>
      <p>Hello {name}. You watch and listen; raise your hand or type a question during the class.</p>
      <button id="join" onClick={() => setJoined(true)}>
        Join the class
      </button>
      <p role="status" id="status">
        {status}
      </p>
    </section>
  );
}

function NameForm({ id }: { id: string }) {
  const router = useRouter();
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => setKey(new URLSearchParams(location.hash.slice(1)).get('k')), []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await post(`/api/classes/${id}/join`, { key, name: new FormData(e.currentTarget).get('name') });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  if (!key) return <p>Open the class link exactly as you were sent it.</p>;
  return (
    <form onSubmit={submit}>
      <label>
        Your name <input id="name" name="name" maxLength={40} required />
      </label>
      <button id="enter">Continue</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function Watch() {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const playback = usePlaybackBlocked();
  const steps = useMessages(TOPIC.step);
  const hands = useMessages(TOPIC.hand);
  const questions = useMessages(TOPIC.question);
  const sync = useMessages(TOPIC.sync);
  const [swapped, setSwapped] = useState(false);
  const [hand, setHand] = useState(false);
  const [note, setNote] = useState('');

  // Ask the instructor for the current step once messages are open: steps
  // sent before this student came in are not stored anywhere.
  const asked = useRef(false);
  useEffect(() => {
    if (sync.state !== 'open' || asked.current) return;
    asked.current = true;
    sendWithRetry(() => sync.send('current step', { to: ['instructor'] })).catch(() => (asked.current = false));
  }, [sync]);

  const last = [...steps.messages].reverse().find((m) => !m.from || m.from.identity === 'instructor');
  const step = last ? parseStep(last.payload) : null;

  async function toggleHand() {
    try {
      await sendWithRetry(() => hands.send(hand ? 'down' : 'up', { to: ['instructor'] }));
      setHand(!hand);
      setNote('');
    } catch (err) {
      setNote(`Not sent: ${(err as Error).message}`);
    }
  }
  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const text = cleanQuestion(String(new FormData(form).get('question') ?? ''));
    if (!text) return;
    try {
      await sendWithRetry(() => questions.send(text, { to: ['instructor'] }));
      form.reset();
      setNote('Question sent to the instructor.');
    } catch (err) {
      setNote(`Not sent: ${(err as Error).message}`);
    }
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  const { large, small } = studentLayout(participants, swapped);
  return (
    <section>
      <p className="controls">
        <button id="leave" onClick={() => void disconnect()}>
          Leave
        </button>
        <button id="swap" onClick={() => setSwapped((s) => !s)}>
          Swap counter and face
        </button>
        <button id="hand" onClick={() => void toggleHand()}>
          {hand ? 'Lower hand' : 'Raise hand'}
        </button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        {state === 'reconnecting' && <span>Reconnecting...</span>}
      </p>
      <p className="step" id="step">
        {step ? `Step ${step.index + 1} of ${step.total}: ${step.text}` : 'The instructor has not started the recipe yet.'}
      </p>
      <div className="views">
        {large ? <Tile p={large} size="large" label={large.identity === 'instructor' ? 'Instructor' : 'Counter view'} /> : <p>Waiting for the instructor...</p>}
        {small && <Tile p={small} size="small" label={small.identity === 'instructor' ? 'Instructor' : 'Counter view'} />}
      </div>
      <form onSubmit={ask}>
        <label>
          Question for the instructor <input id="question" name="question" maxLength={300} />
        </label>
        <button id="ask">Send</button>
      </form>
      <p role="status" id="note">
        {note}
      </p>
    </section>
  );
}
