'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider, useRemoteParticipants, useRoom, VideoTrack } from '@purpleume/react';

import { post, type Board, type PublicQuestion } from './types';
import { useServerMessage } from './use-server-message';

export function Viewer() {
  const [ready, setReady] = useState(false);
  const [ended, setEnded] = useState('');
  const [session, setSession] = useState(0);
  // The id cookie first: the token route and the votes need it.
  useEffect(() => {
    void fetch('/api/me', { cache: 'no-store' }).then(() => setReady(true));
  }, []);
  if (!ready) return <p role="status">Loading...</p>;
  if (ended) return <p role="status">{ended}</p>;
  return (
    <RoomProvider
      key={session}
      getToken={async () => (await post('/api/token')).token as string}
      options={{ messages: true }}
      onDisconnected={(reason) => {
        if (reason === 'room_closed') setEnded('The session has ended. Thank you for your questions.');
        else if (reason !== 'client_initiated') setTimeout(() => setSession((s) => s + 1), 2000);
      }}
    >
      <Session />
      <RoomAudio />
    </RoomProvider>
  );
}

function Session() {
  const { state } = useRoom();
  const guest = useRemoteParticipants().find((p) => p.identity === 'guest');
  const [board, setBoard] = useState<Board>({ approved: [], current: null });
  const [voted, setVoted] = useState<string[]>([]);

  const load = useCallback(async () => {
    const res = await fetch('/api/questions', { cache: 'no-store' });
    if (res.ok) setBoard((await res.json()) as Board);
  }, []);
  // Loaded when the page opens, so late joiners see the card and the list;
  // then on the server's messages, and every 15 seconds for the vote counts.
  useEffect(() => {
    void load();
    void fetch('/api/me', { cache: 'no-store' })
      .then((r) => r.json())
      .then((me: { voted: string[] }) => setVoted(me.voted));
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [load]);
  useServerMessage('question', (data) => setBoard((b) => ({ ...b, current: (data as { question: PublicQuestion | null }).question })));
  useServerMessage('questions', () => void load());

  async function vote(id: string) {
    try {
      await post('/api/questions/vote', { id });
    } catch {
      // already voted: nothing to do
    }
    setVoted((v) => [...v, id]);
    await load();
  }

  return (
    <>
      <div className="screen">
        {guest?.camera && !guest.camera.muted ? <VideoTrack track={guest.camera} data-identity="guest" /> : <div className="off">{state === 'connected' ? 'The guest is not on camera yet.' : 'Connecting...'}</div>}
        {board.current && (
          <div className="card" id="card">
            <small>{board.current.name} asks</small>
            {board.current.text}
          </div>
        )}
      </div>
      <Ask />
      <h2>Questions</h2>
      <ul className="list" id="approved">
        {board.approved.map((q) => (
          <li key={q.id} data-question={q.id}>
            <span>
              {q.text} <small className="muted">({q.name})</small>
            </span>
            <strong>{q.votes}</strong>
            <button disabled={voted.includes(q.id)} onClick={() => void vote(q.id)}>
              Upvote
            </button>
          </li>
        ))}
      </ul>
      {board.approved.length === 0 && <p className="muted">No questions on the list yet.</p>}
    </>
  );
}

function Ask() {
  const [note, setNote] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    try {
      await post('/api/questions', { name: data.get('name'), text: data.get('text') });
      (form.elements.namedItem('text') as HTMLInputElement).value = '';
      setNote('Sent. It appears on the list once the moderator approves it.');
    } catch (err) {
      setNote((err as Error).message);
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} id="ask">
      <label>
        Name
        <input name="name" maxLength={30} placeholder="Anonymous" />
      </label>
      <label>
        Your question
        <input name="text" maxLength={200} required size={50} />
      </label>
      <button>Ask</button>
      {note && <span role="status">{note}</span>}
    </form>
  );
}
