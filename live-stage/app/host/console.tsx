'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { Room } from '@purpleume/rtc';

import { StageGrid, message, onStage, post, sleep, spendingLimit, watchRoom } from '../stage-view';

type Person = { id: string; name: string; identity?: string };
type Whip = { server: string; token: string; hours: number };

async function getToken(): Promise<string> {
  const res = await post('/api/host/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

const SPENDING_LIMIT_NOTE =
  'The room was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then reload the page.';

export function Console() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [note, setNote] = useState('');
  const [hands, setHands] = useState<Person[]>([]);
  const [stage, setStage] = useState<Person[]>([]);
  const [whip, setWhip] = useState<Whip | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const current = useRef<Room | null>(null);

  // Raised hands and the stage, every 2 seconds. A 401 means "not signed in".
  useEffect(() => {
    if (signedIn === false) return;
    let stop = false;
    void (async () => {
      while (!stop) {
        const res = await post('/api/host/stage').catch(() => null);
        if (stop) return;
        if (res?.status === 401) return setSignedIn(false);
        if (res && !res.ok && signedIn === null) {
          // A missing setting, for example: say what the server said.
          setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
          return setSignedIn(false);
        }
        if (res?.ok) {
          const body = await res.json();
          setSignedIn(true);
          setHands(body.hands);
          setStage(body.stage);
        }
        await sleep(2000);
      }
    })();
    return () => {
      stop = true;
    };
  }, [signedIn]);

  // Joins the room as soon as the host is signed in: to see the guests, and to
  // go live with the camera.
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void (async () => {
      try {
        const r = await Room.connect(await getToken(), { getToken });
        if (cancelled) return void r.disconnect();
        current.current = r;
        watchRoom(r, refresh);
        r.on('disconnected', ({ reason, error }) => {
          if (spendingLimit(error)) setNote(SPENDING_LIMIT_NOTE);
          else setNote(`Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}. Reload the page to join again.`);
          setRoom(null);
        });
        setRoom(r);
      } catch (err) {
        if (!cancelled) setNote(spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`);
      }
    })();
    return () => {
      cancelled = true;
      void current.current?.disconnect();
      current.current = null;
      setRoom(null);
    };
  }, [signedIn]);

  async function goLive(): Promise<void> {
    if (!room) return;
    try {
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
      setNote('');
    } catch (err) {
      setNote(`Camera or microphone: ${message(err)}`);
    }
    refresh();
  }

  async function stopCamera(): Promise<void> {
    if (!room) return;
    await room.localParticipant.unpublish('camera');
    await room.localParticipant.unpublish('microphone');
    refresh();
  }

  async function act(path: string, viewer: string): Promise<void> {
    const res = await post(path, { viewer });
    if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    else setNote('');
  }

  async function showWhip(): Promise<void> {
    const res = await post('/api/host/whip');
    if (res.ok) setWhip(await res.json());
    else setNote(`The server answered ${res.status}.`);
  }

  if (signedIn === null) return <p>Loading...</p>;
  if (!signedIn)
    return (
      <>
        {note && <p role="alert">{note}</p>}
        <SignIn
          onDone={() => {
            setNote('');
            setSignedIn(true);
          }}
        />
      </>
    );

  const live = room ? room.localParticipant.publications.size > 0 : false;
  const inRoom = new Set(room ? [...room.remoteParticipants.values()].map((p) => p.identity) : []);

  return (
    <>
      <p role="status" className="status">
        {!room && !note && 'Connecting...'}
        {room && (live ? 'You are live.' : 'You are not live. Go live with the camera, or broadcast from OBS.')}
        {note && <span className="note"> {note}</span>}
      </p>

      <div className="controls">
        {room && !live && <button onClick={() => void goLive()}>Go live with camera</button>}
        {room && live && <button onClick={() => void stopCamera()}>Stop camera</button>}
        {!whip && <button onClick={() => void showWhip()}>Broadcast from OBS</button>}
        {room && room.playbackBlockedElements.length > 0 && <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>}
        <button
          onClick={() =>
            void post('/api/host/sign-out').then(() => {
              setWhip(null);
              setSignedIn(false);
            })
          }
        >
          Sign out
        </button>
      </div>

      {whip && (
        <section className="whip" aria-label="OBS settings">
          <p>
            In OBS, open <b>Settings &gt; Stream</b>, choose the service <b>WHIP</b> and enter these. OBS can connect with this token for {whip.hours} hours.
            Treat it like a password. Stop the camera here first: the page and OBS would both be on stage.
          </p>
          <label>
            Server <input readOnly value={whip.server} onFocus={(e) => e.target.select()} />
          </label>
          <label>
            Bearer Token <input readOnly type="password" value={whip.token} onFocus={(e) => e.target.select()} />
          </label>
        </section>
      )}

      <div className="host">
        <div>{room && <StageGrid room={room} people={onStage(room, ['host', 'studio'])} empty="Nobody is on stage." />}</div>
        <aside>
          <h2>Raised hands</h2>
          {hands.length === 0 ? (
            <p className="note">None.</p>
          ) : (
            <ul className="people">
              {hands.map((p) => (
                <li key={p.id}>
                  {p.name || 'Guest'} <button onClick={() => void act('/api/host/bring', p.id)}>Bring on stage</button>
                </li>
              ))}
            </ul>
          )}
          <h2>On stage</h2>
          {stage.length === 0 ? (
            <p className="note">No guests.</p>
          ) : (
            <ul className="people">
              {stage.map((p) => (
                <li key={p.id}>
                  {p.name || 'Guest'}
                  {p.identity && !inRoom.has(p.identity) && <span className="note"> (joining)</span>}{' '}
                  <button onClick={() => void act('/api/host/send-back', p.id)}>Send back</button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  return (
    <form
      className="join"
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await post('/api/host/sign-in', { passcode });
        if (res.ok) return onDone();
        setError((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
      }}
    >
      {error && <p role="alert">{error}</p>}
      <label>
        Host passcode <input type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} autoComplete="current-password" />
      </label>{' '}
      <button>Sign in</button>
    </form>
  );
}
