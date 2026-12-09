'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { PurpleumeError } from '@purpleume/rtc';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, usePlaybackBlocked, useRemoteParticipants, useRoom, useTracks, VideoTrack } from '@purpleume/react';

type Me = { role: 'guide'; title: string; start: number } | { role: 'visitor'; title: string; start: number; identity: string; speaker: boolean };

function describe(err: Error): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/** Messages can still be connecting just after they open: try a few times. */
async function sendWithRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected') || i >= 4) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

export default function TourPage() {
  return (
    <Suspense fallback={<main>Loading...</main>}>
      <Tour />
    </Suspense>
  );
}

// The tour, for the guide (on a phone, streaming) and for ticket holders.
function Tour() {
  const id = useSearchParams().get('id') ?? '';
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/tours/${encodeURIComponent(id)}/me`);
    const data = await res.json().catch(() => ({}));
    if (res.ok) setMe(data);
    else setError(data.error ?? `The server answered ${res.status}.`);
  }, [id]);
  useEffect(() => void refresh(), [refresh]);
  // A visitor's page asks every ten seconds whether the guide invited them,
  // in case the invitation message arrived while it was reconnecting.
  useEffect(() => {
    if (me?.role !== 'visitor' || me.speaker || !joined) return;
    const t = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(t);
  }, [me, joined, refresh]);

  if (error)
    return (
      <main>
        <p role="alert">{error}</p>
        <Link href="/">Enter a ticket</Link>
      </main>
    );
  if (!me) return <main>Loading...</main>;
  const speaker = me.role === 'visitor' && me.speaker;
  return (
    <main className="wide">
      <h1>
        {me.title} <span className="muted">{new Date(me.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
      </h1>
      {note && <p role="status">{note}</p>}
      {!joined ? (
        <button id="join" onClick={() => setJoined(true)}>
          {me.role === 'guide' ? 'Start the tour' : 'Watch the tour'}
        </button>
      ) : (
        <RoomProvider
          // A visitor invited to speak joins again: the new token allows the microphone.
          key={speaker ? 'speaker' : 'listener'}
          getToken={async () => {
            const res = await fetch(`/api/tours/${encodeURIComponent(id)}/token`, { method: 'POST' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
            return data.token as string;
          }}
          options={{ messages: true }}
          onError={(err) => {
            setJoined(false);
            setNote(describe(err));
          }}
          onDisconnected={(reason) => {
            setJoined(false);
            if (reason !== 'client_initiated') setNote(`Disconnected: ${reason}.`);
          }}
        >
          {me.role === 'guide' ? <GuideView tourId={id} /> : <VisitorView speaker={speaker} onInvited={() => void refresh()} />}
        </RoomProvider>
      )}
    </main>
  );
}

function GuideView({ tourId }: { tourId: string }) {
  const { state } = useRoom();
  // The phone's back camera: the guide films the paintings, not themselves.
  const camera = useCamera({ facingMode: 'environment' });
  const microphone = useMicrophone();
  const visitors = useRemoteParticipants();
  const { messages } = useMessages('question');
  const [invited, setInvited] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);

  async function invite(identity: string) {
    const res = await fetch('/api/guide/invite', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tour: tourId, identity }) });
    if (res.ok) setInvited((i) => [...i, identity]);
    else setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
  }

  const speaking = visitors.filter((p) => p.microphone && !p.microphone.muted);
  return (
    <section aria-label="Guide">
      {state === 'reconnecting' && <p role="status">Reconnecting... keep walking slowly or wait for a stronger signal.</p>}
      <figure className="guide">{camera.track ? <VideoTrack track={camera.track} /> : <div className="off">Camera starting...</div>}</figure>
      <p className="controls">
        <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
        <span id="visitors" className="muted">
          {visitors.length} watching{speaking.length > 0 && `, speaking: ${speaking.map((p) => p.name).join(', ')}`}
        </span>
      </p>
      {note && <p role="status">{note}</p>}
      <h2>Questions</h2>
      <ol id="questions" className="questions">
        {messages.map((m) => (
          <li key={m.id}>
            <b>{m.participant?.name ?? m.from?.identity}</b>: {m.payload.slice(0, 300)}{' '}
            {m.from && !invited.includes(m.from.identity) && (
              <button className="invite" onClick={() => void invite(m.from!.identity)}>
                Invite to speak
              </button>
            )}
          </li>
        ))}
      </ol>
      <RoomAudio />
    </section>
  );
}

function VisitorView({ speaker, onInvited }: { speaker: boolean; onInvited: () => void }) {
  const { state } = useRoom();
  const cameras = useTracks({ sources: ['camera'], remoteOnly: true });
  const guide = cameras.find((t) => t.participant.identity === 'guide');
  const playback = usePlaybackBlocked();
  const microphone = useMicrophone();
  const questions = useMessages('question');
  const invites = useMessages('invite');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');

  // The server's invitation: it has no `from`, so no visitor can fake it.
  useEffect(() => {
    if (!speaker && invites.messages.some((m) => !m.from)) onInvited();
  }, [invites.messages, speaker, onInvited]);

  return (
    <section aria-label="Tour">
      {state === 'reconnecting' && <p role="status">The stream is catching up...</p>}
      {playback.blocked && (
        <button id="play" onClick={() => void playback.resume()}>
          Play sound
        </button>
      )}
      <figure className="guide" data-identity="guide">
        {guide?.track && !guide.track.muted ? <VideoTrack track={guide.track} /> : <div className="off">Waiting for the guide...</div>}
      </figure>
      {speaker && (
        <p className="controls">
          {microphone.track ? (
            <button id="mute" onClick={() => void microphone.setMuted(!microphone.muted)}>
              {microphone.muted ? 'Speak again' : 'Stop speaking'}
            </button>
          ) : (
            <button id="speak" onClick={() => void microphone.start().catch((err: Error) => setNote(describe(err)))}>
              Speak
            </button>
          )}{' '}
          <span className="muted">The guide invited you to speak.</span>
        </p>
      )}
      <form
        aria-label="Ask a question"
        onSubmit={async (e) => {
          e.preventDefault();
          const payload = text.trim();
          if (!payload) return;
          try {
            // To the guide only: other visitors do not see it.
            await sendWithRetry(() => questions.send(payload.slice(0, 300), { to: ['guide'] }));
            setText('');
            setNote('Sent to the guide.');
          } catch (err) {
            setNote(err instanceof PurpleumeError && err.code === 'not_found' ? 'The guide is not here yet.' : describe(err as Error));
          }
        }}
      >
        <label>
          Ask the guide <input id="question" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} />
        </label>
        <button id="ask" disabled={!questions.canSend}>
          Send
        </button>
      </form>
      {note && <p role="status">{note}</p>}
      <RoomAudio />
    </section>
  );
}
