'use client';

import { useCallback, useEffect, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useParticipants, useRoom, VideoTrack } from '@purpleume/react';

import { post } from './post';

type Present = { identity: string; name: string; microphone: boolean; camera: boolean };
type Team = { team: string; room: string; people: Present[] };

/** Leave a room after this long without a key press, a click or a mouse move. */
const IDLE_MINUTES = 30;

export function Office({ me }: { me: { id: string; name: string } }) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [here, setHere] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch('/api/floor', { cache: 'no-store' });
    if (res.ok) setTeams(((await res.json()) as { teams: Team[] }).teams);
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function knock(team: string, to: Present) {
    const text = window.prompt(`A short note to ${to.name}:`, 'Got a minute?');
    if (text === null) return;
    try {
      await post('/api/knock', { team, to: to.identity, text });
      setNote(`Knocked on ${to.name}'s door.`);
    } catch (err) {
      setNote((err as Error).message);
    }
  }

  return (
    <>
      <p className="muted">
        Signed in as {me.name}. {note}
      </p>
      <div className="floor">
        {teams.map((t) => (
          <section key={t.team} className={here === t.team ? 'team here' : 'team'} data-team={t.team}>
            <h2>{t.team}</h2>
            <ul className="people">
              {t.people.map((p) => (
                <li key={p.identity} data-identity={p.identity}>
                  <span className={p.microphone ? 'dot on' : 'dot'} title={p.microphone ? 'microphone on' : 'microphone off'} />
                  <span>{p.identity === me.id ? `${p.name} (you)` : p.name}</span>
                  {p.identity !== me.id && here !== t.team && <button onClick={() => void knock(t.team, p)}>Knock</button>}
                </li>
              ))}
            </ul>
            {t.people.length === 0 && <p className="muted">Nobody here.</p>}
            {here !== t.team && <button onClick={() => setHere(t.team)}>Drop in</button>}
          </section>
        ))}
      </div>
      {here && (
        <RoomProvider
          key={here}
          getToken={async () => (await post('/api/token', { team: here })).token as string}
          options={{ messages: true }}
          onDisconnected={() => {
            setHere(null);
            void refresh();
          }}
        >
          <TeamRoom team={here} />
          <RoomAudio />
        </RoomProvider>
      )}
    </>
  );
}

function TeamRoom({ team }: { team: string }) {
  const { state, disconnect } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const participants = useParticipants();
  const knocks = useMessages('knock').messages.filter((m) => !m.from); // only the server sends knocks

  // Joined with the microphone and the camera off: a forgotten tab stays
  // silent, and after IDLE_MINUTES without input it leaves the room.
  useEffect(() => {
    let last = Date.now();
    const seen = () => (last = Date.now());
    const events = ['keydown', 'pointerdown', 'pointermove'] as const;
    for (const e of events) window.addEventListener(e, seen, { passive: true });
    const timer = setInterval(() => {
      if (Date.now() - last > IDLE_MINUTES * 60_000) void disconnect();
    }, 30_000);
    return () => {
      clearInterval(timer);
      for (const e of events) window.removeEventListener(e, seen);
    };
  }, [disconnect]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining {team}...</p>;
  const micOn = microphone.enabled && !microphone.muted;
  return (
    <section>
      <p className="controls">
        <strong>In {team}</strong>
        <button onClick={() => void (microphone.enabled ? microphone.setMuted(!microphone.muted) : microphone.start())}>{micOn ? 'Mute' : 'Unmute'}</button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
        <button onClick={() => void disconnect()}>Leave</button>
        {state === 'reconnecting' && <span>Reconnecting...</span>}
      </p>
      {knocks.map((k) => {
        const { from, text } = JSON.parse(k.payload) as { from: string; text: string };
        return (
          <p key={k.id} className="knock" role="status">
            <strong>{from}</strong> knocks: {text}
          </p>
        );
      })}
      <div className="tiles">
        {participants.map((p) => (
          <figure key={p.identity} data-identity={p.identity}>
            {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">{p.name ?? p.identity}</div>}
            <figcaption>
              {p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}
              {p.microphone && !p.microphone.muted ? '' : ' (muted)'}
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
