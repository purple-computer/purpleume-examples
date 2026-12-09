'use client';

// The call. For the Deaf participant the interpreter is pinned large, also
// beside a shared screen; the others see a grid. Everybody gets a chat for
// spelling things out and on-screen notices for what would otherwise be heard.
import { memo, useEffect, useRef, useState, type FormEvent } from 'react';
import { PurpleumeError, type RemoteTrackPublication } from '@purpleume/rtc';
import {
  RoomAudio,
  RoomProvider,
  useCamera,
  useLocalParticipant,
  useMessages,
  useMicrophone,
  useParticipants,
  useRoom,
  useRoomEvent,
  useScreenShare,
  useTracks,
  VideoTrack,
  type ParticipantState,
} from '@purpleume/react';

import { fetchJson } from './fetch-json';

export type Role = 'deaf' | 'hearing' | 'interpreter';

export function describe(err: Error): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/** Signing needs smooth motion: 30 frames a second at 720p for the interpreter. */
export const INTERPRETER_CAMERA = { width: 1280, height: 720, frameRate: 30 };

export function Call({ code, role, interpreter, onEnded }: { code: string; role: Role; interpreter: string; onEnded: (text: string) => void }) {
  return (
    <RoomProvider
      getToken={async () => (await fetchJson<{ token: string }>(`/api/join/${code}/token`, { method: 'POST' })).token}
      options={{ messages: true }}
      onError={(err) => onEnded(describe(err))}
      onDisconnected={(reason) => onEnded(reason === 'room_closed' ? 'The call has ended.' : reason === 'client_initiated' ? 'You left the call.' : `The connection ended: ${reason}.`)}
    >
      <InCall role={role} interpreter={interpreter} />
      <RoomAudio />
    </RoomProvider>
  );
}

function InCall({ role, interpreter }: { role: Role; interpreter: string }) {
  const { state, disconnect } = useRoom();
  const camera = useCamera(role === 'interpreter' ? INTERPRETER_CAMERA : undefined);
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const me = useLocalParticipant();
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;
  return (
    <section className="call" aria-label="Call">
      <div>
        {state === 'reconnecting' && <p className="warn" role="status">Connection lost. Reconnecting...</p>}
        {role === 'interpreter' && (me?.connectionQuality === 'poor' || me?.connectionQuality === 'lost') && (
          <p className="warn" id="quality" role="status">
            Your connection is weak: your signing may not come through clearly. Move closer to the router or use a cable.
          </p>
        )}
        {role === 'deaf' ? <PinnedLayout interpreter={interpreter} /> : <Grid interpreter={interpreter} />}
        <p className="controls">
          <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
          <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
          {role !== 'interpreter' && (
            <button id="share" onClick={() => void screen.toggle().catch((err: Error) => setNote(describe(err)))}>
              {screen.enabled ? 'Stop sharing' : 'Share screen'}
            </button>
          )}
          <button onClick={() => void disconnect()}>Leave</button>
        </p>
        {note && <p role="status">{note}</p>}
      </div>
      <div>
        <Notices />
        <Chat />
      </div>
    </section>
  );
}

// purpleume:excerpt start
/**
 * The Deaf participant's view: the interpreter large and fixed, whoever speaks.
 * With a shared screen, the interpreter keeps a large panel beside it.
 */
function PinnedLayout({ interpreter }: { interpreter: string }) {
  const participants = useParticipants();
  const screens = useTracks({ sources: ['screen'] });
  const pinned = participants.find((p) => p.identity === interpreter);
  const others = participants.filter((p) => p.identity !== interpreter);

  // Ask for the interpreter's top simulcast layer, and give it the bandwidth
  // first when the connection cannot carry everything.
  const publication = pinned && !pinned.isLocal ? (pinned.camera?.publication as RemoteTrackPublication | undefined) : undefined;
  useEffect(() => {
    publication?.setQuality('high');
    publication?.setPriority(1);
  }, [publication]);

  return (
    <div className={screens[0] ? 'pinned with-screen' : 'pinned'}>
      {screens[0] && (
        <figure className="screen" data-source="screen">
          <VideoTrack track={screens[0].track} />
        </figure>
      )}
      <figure className="interpreter" data-identity={interpreter}>
        {pinned?.camera && !pinned.camera.muted ? <VideoTrack track={pinned.camera} /> : <div className="off">{pinned ? 'Interpreter camera off' : 'Waiting for the interpreter...'}</div>}
        <figcaption>{pinned?.name ?? 'Interpreter'}</figcaption>
      </figure>
      <div className="small">
        {others.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
    </div>
  );
}
// purpleume:excerpt end

/** The others' view: everybody the same size, the interpreter marked. */
function Grid({ interpreter }: { interpreter: string }) {
  const participants = useParticipants();
  const screens = useTracks({ sources: ['screen'] });
  return (
    <>
      {screens[0] && (
        <figure className="screen" data-source="screen">
          <VideoTrack track={screens[0].track} />
        </figure>
      )}
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} interpreter={p.identity === interpreter} />
        ))}
      </div>
    </>
  );
}

/** What would otherwise be heard, shown: someone joining or leaving. */
function Notices() {
  const [notices, setNotices] = useState<{ id: number; text: string }[]>([]);
  const add = (text: string) => setNotices((n) => [{ id: Date.now() + Math.random(), text }, ...n].slice(0, 5));
  useRoomEvent('participantJoined', (e) => add(`${e.participant.name ?? e.participant.identity} joined`));
  useRoomEvent('participantLeft', (e) => add(`${e.participant.name ?? e.participant.identity} left`));
  if (notices.length === 0) return null;
  return (
    <ul className="notices" id="notices" aria-live="polite">
      {notices.map((n) => (
        <li key={n.id}>{n.text}</li>
      ))}
    </ul>
  );
}

/** Text beside the video, for names, addresses and numbers, on the topic "chat". */
function Chat() {
  const { messages, send, canSend } = useMessages('chat');
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    const payload = text.trim();
    if (!payload) return;
    // Right after joining, the message channel can still be opening: retry
    // not_connected a few times, then give up with the error.
    for (let attempt = 0; ; attempt++) {
      try {
        await send(payload);
        setText('');
        setError('');
        return;
      } catch (err) {
        if (!(err instanceof PurpleumeError && err.code === 'not_connected') || attempt >= 5) return setError(describe(err as Error));
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }

  return (
    <aside className="chat" aria-label="Chat">
      <ol id="chat-log">
        {messages.map((m) => (
          <li key={m.id}>
            <strong>{m.isLocal ? 'You' : (m.participant?.name ?? m.from?.identity)}:</strong> {m.payload}
          </li>
        ))}
      </ol>
      <form onSubmit={submit}>
        <input id="chat-text" aria-label="Message" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Spell a name, an address, a number" />
        <button disabled={!canSend}>Send</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </aside>
  );
}

const Tile = memo(function Tile({ participant: p, interpreter = false }: { participant: ParticipantState; interpreter?: boolean }) {
  return (
    <figure data-identity={p.identity} className={interpreter ? 'interpreter' : undefined}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? 'You' : p.name}
        {p.microphone?.muted && ' (muted)'}
      </figcaption>
    </figure>
  );
});
