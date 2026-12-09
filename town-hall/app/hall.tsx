'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import {
  RoomAudio,
  RoomProvider,
  useCamera,
  useMessages,
  useMicrophone,
  useParticipants,
  usePlaybackBlocked,
  useRoom,
  useScreenShare,
  useTracks,
  VideoTrack,
  type ParticipantState,
} from '@purpleume/react';

import { cleanQuestion, isHost, type OnScreen, type Role } from '@/lib/town-hall';

import { SignOut } from './sign-in';

async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error ?? `The server answered ${res.status}.`);
  return answer.token;
}

function describe(err: Error): string {
  if (err instanceof PurpleumeError && err.code === 'limit_exceeded') return 'The town hall is full for the plan of this account.';
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

export function Hall({ role, name }: { role: Role; name: string }) {
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');
  if (!joined) {
    return (
      <>
        <p>
          Signed in as <b>{name}</b> ({role === 'host' ? 'on stage' : 'watching'}). <SignOut />
        </p>
        <button id="join" onClick={() => (setNote(''), setJoined(true))}>
          {role === 'host' ? 'Go on stage' : 'Watch the town hall'}
        </button>
        {note && <p role="alert">{note}</p>}
      </>
    );
  }
  return (
    <RoomProvider
      getToken={getToken}
      // Questions and the question on screen travel as messages.
      options={{ messages: true }}
      onError={(err) => {
        setJoined(false);
        setNote(describe(err));
      }}
      onDisconnected={(reason, err) => {
        setJoined(false);
        setNote(reason === 'client_initiated' ? '' : reason === 'room_closed' ? 'The town hall has ended.' : err ? describe(err) : `Disconnected: ${reason}.`);
      }}
    >
      <Stage role={role} />
      <RoomAudio />
    </RoomProvider>
  );
}

function Stage({ role }: { role: Role }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const screens = useTracks({ sources: ['screen'] });
  const playback = usePlaybackBlocked();
  const onScreen = useOnScreen();
  const speakers = participants.filter((p) => isHost(p.identity));
  const watching = participants.length - speakers.length;

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;
  return (
    <>
      {state === 'reconnecting' && <p role="status">Reconnecting...</p>}
      {playback.blocked && (
        <button id="play" onClick={() => void playback.resume()}>
          Click to play the sound
        </button>
      )}
      {onScreen && (
        <p id="on-screen" className="on-screen">
          <b>{onScreen.asker} asks:</b> {onScreen.question}
        </p>
      )}
      {screens[0] && (
        <figure className="slides" data-source="screen">
          <VideoTrack track={screens[0].track} />
        </figure>
      )}
      <div className="speakers">
        {speakers.length === 0 && <p className="muted">Nobody is on stage yet.</p>}
        {speakers.map((p) => (
          <Speaker key={p.identity} participant={p} />
        ))}
      </div>
      <p className="muted">{watching} watching</p>
      {role === 'host' ? <HostControls /> : <AskBox speakers={speakers.map((p) => p.identity)} />}
      <p>
        <button id="leave" onClick={() => void disconnect()}>
          Leave
        </button>
      </p>
    </>
  );
}

/** The last question the server put on screen. Only messages without a sender count. */
function useOnScreen(): { question: string; asker: string } | null {
  const { messages } = useMessages('on-screen');
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].from) continue; // from a participant: not from the server
    try {
      const shown = JSON.parse(messages[i].payload) as OnScreen;
      return shown.question === null ? null : shown;
    } catch {
      return null;
    }
  }
  return null;
}

const Speaker = memo(function Speaker({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">{p.name}</div>}
      <figcaption>
        {p.isLocal ? `${p.name} (you)` : p.name}
        {p.microphone?.muted && ' (muted)'}
      </figcaption>
    </figure>
  );
});

/** On stage: camera, microphone, slides, and the questions sent to the hosts. */
function HostControls() {
  const { state } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const questions = useMessages('question', { limit: 200 });
  const [note, setNote] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);

  const show = useCallback(async (question: string | null, asker?: string) => {
    const res = await fetch('/api/on-screen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, asker }) });
    if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
  }, []);

  // Questions come from employees; a host's own messages on this topic are ignored.
  const inbox = questions.messages.filter((m) => m.from && !isHost(m.from.identity));
  return (
    <section aria-label="Host">
      <p className="controls">
        <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Stop camera' : 'Start camera'}</button>
        <button id="share" onClick={() => void screen.toggle().catch((err: Error) => setNote(describe(err)))}>
          {screen.enabled ? 'Stop sharing slides' : 'Share slides'}
        </button>
        <button id="clear" onClick={() => void show(null)}>
          Take the question down
        </button>
      </p>
      <h2>Questions ({inbox.length})</h2>
      <ol id="inbox" className="inbox">
        {inbox.map((m) => {
          const text = cleanQuestion(m.payload);
          const asker = m.participant?.name ?? 'Someone';
          return (
            <li key={m.id}>
              <b>{asker}:</b> {text}{' '}
              <button className="show" onClick={() => void show(text, asker)}>
                Put on screen
              </button>
            </li>
          );
        })}
      </ol>
      {note && <p role="alert">{note}</p>}
    </section>
  );
}

/** Watching: a question box that sends to the hosts only. */
function AskBox({ speakers }: { speakers: string[] }) {
  const questions = useMessages('question');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const mine = questions.messages.filter((m) => m.isLocal);
  return (
    <section aria-label="Ask a question">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const question = cleanQuestion(text);
          if (!question) return;
          try {
            // `to` keeps the question between you and the hosts (at most 16 identities).
            await questions.send(question, { to: speakers.slice(0, 16) });
            setText('');
            setNote('');
          } catch (err) {
            setNote(describe(err as Error));
          }
        }}
      >
        <input id="question" value={text} onChange={(e) => setText(e.target.value)} maxLength={280} placeholder="Ask the speakers a question" aria-label="Question" />{' '}
        <button id="ask" disabled={!questions.canSend || speakers.length === 0 || !text.trim()}>
          Ask
        </button>
      </form>
      {mine.length > 0 && (
        <ul className="muted">
          {mine.map((m) => (
            <li key={m.id}>You asked: {m.payload}</li>
          ))}
        </ul>
      )}
      {note && <p role="alert">{note}</p>}
    </section>
  );
}
