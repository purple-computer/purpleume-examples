import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioTrack,
  type ParticipantState,
  useCamera,
  useMessages,
  useMicrophone,
  useParticipants,
  usePlaybackBlocked,
  useRoom,
  useRoomEvent,
  VideoTrack,
} from '@purpleume/react';

import { describe } from './describe';
import { canStart, CHARACTERS, decode, encode, LOBBY_TOPIC, matchFromServer, MATCH_TOPIC, NEW_PLAYER, type Character, type PlayerState } from './lobby';
import { report, startMatch, type Session } from './session';

export function LobbyScreen({ session, onMatch }: { session: Session; onMatch: (match: string) => void }) {
  const { room, state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera({ width: 640, height: 360 });
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  // Lobby messages arrive through useRoomEvent below; this hook gives the
  // message connection's state and `send` on the lobby topic.
  const lobby = useMessages(LOBBY_TOPIC, { limit: 1 });
  const [me, setMe] = useState<PlayerState>(NEW_PLAYER);
  const [others, setOthers] = useState<ReadonlyMap<string, PlayerState>>(new Map());
  const [silenced, setSilenced] = useState<ReadonlySet<string>>(new Set());
  const [note, setNote] = useState('');
  const meRef = useRef(me);
  meRef.current = me;

  // The microphone at once; the camera is the player's choice (on by default here).
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    microphone.start().catch(() => {});
    camera.start().catch(() => {});
  }, [state, camera, microphone]);

  const sendRef = useRef(lobby.send);
  sendRef.current = lobby.send;
  const send = useCallback((payload: string, to?: string) => sendRef.current(payload, to ? { to } : undefined).catch(() => {}), []);

  // purpleume:excerpt start
  // Ready and picks of the others; newcomers asking for everyone's state; and
  // the match, which only the server can post (it arrives without a sender).
  useRoomEvent('message', (ev) => {
    if (ev.topic === MATCH_TOPIC) {
      const match = matchFromServer(ev.payload, ev.from !== undefined);
      if (match) onMatch(match);
      return;
    }
    if (ev.topic !== LOBBY_TOPIC || !ev.from) return;
    const m = decode(ev.payload);
    if (m?.t === 'state') setOthers((prev) => new Map(prev).set(ev.from!.identity, { character: m.character, ready: m.ready }));
    if (m?.t === 'hello') void send(encode({ t: 'state', ...meRef.current }), ev.from.identity);
  });

  // When messages open: ask for everyone's state, and tell them ours.
  useEffect(() => {
    if (lobby.state !== 'open') return;
    void send(encode({ t: 'hello' }));
    void send(encode({ t: 'state', ...meRef.current }));
  }, [lobby.state, send]);

  /** Pick a character or press Ready: the whole entry goes to everyone. */
  function update(next: PlayerState) {
    setMe(next);
    void send(encode({ t: 'state', ...next }));
  }
  // purpleume:excerpt end

  const states = new Map(others).set(session.identity, me);
  const ids = participants.map((p) => p.identity);
  const isHost = session.hostKey !== undefined;

  async function act(work: () => Promise<unknown>) {
    setNote('');
    try {
      await work();
    } catch (err) {
      setNote(describe(err as Error));
    }
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Entering the lobby...</p>;

  return (
    <section>
      <h1>Lobby {session.lobby}</h1>
      <div className="tiles">
        {participants.map((p) => (
          <Tile
            key={p.identity}
            participant={p}
            state={states.get(p.identity)}
            silenced={silenced.has(p.identity)}
            onSilence={() => setSilenced((s) => (s.has(p.identity) ? new Set([...s].filter((x) => x !== p.identity)) : new Set(s).add(p.identity)))}
            onReport={() => act(async () => setNote((await report(session, p.identity)).removed ? `${p.name} was removed` : `Reported ${p.name}`))}
            canRemove={isHost}
          />
        ))}
      </div>
      <p className="controls">
        <label>
          Character{' '}
          <select id="character" value={me.character ?? ''} onChange={(e) => update({ character: (e.target.value || null) as Character | null, ready: false })}>
            <option value="">Pick one</option>
            {CHARACTERS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <button id="ready" disabled={!me.character || !lobby.canSend} onClick={() => update({ ...me, ready: !me.ready })}>
          {me.ready ? 'Not ready' : 'Ready'}
        </button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
        <button onClick={() => void microphone.toggle()}>{microphone.enabled ? 'Mute' : 'Unmute'}</button>
        {isHost && (
          <button id="start" disabled={!canStart(ids, states)} onClick={() => act(() => startMatch(session))}>
            Start the match
          </button>
        )}
        <button onClick={() => void disconnect()}>Leave</button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
      </p>
      <p role="status" id="status">
        {state === 'reconnecting' ? 'Reconnecting...' : note || (isHost ? 'You are the host: start when everyone is ready.' : 'Waiting for the host to start.')}
      </p>
    </section>
  );
}

const Tile = memo(function Tile(props: {
  participant: ParticipantState;
  state: PlayerState | undefined;
  silenced: boolean;
  onSilence: () => void;
  onReport: () => void;
  canRemove: boolean;
}) {
  const { participant: p, state, silenced } = props;
  return (
    <figure className="tile" data-identity={p.identity} data-ready={state?.ready ? 'yes' : 'no'}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="avatar">{state?.character ?? (p.name ?? '?').slice(0, 1)}</div>}
      {/* Each player's voice on its own element, so one player can be silenced here only. */}
      {!p.isLocal && <AudioTrack track={p.microphone} silent={silenced} />}
      <figcaption>
        <strong>{p.name ?? p.identity}</strong> {p.isLocal && '(you)'} · {state?.character ?? 'picking'}{' '}
        {state?.ready && <span className="badge">Ready</span>}
      </figcaption>
      {!p.isLocal && (
        <p className="tile-actions">
          <button onClick={props.onSilence}>{silenced ? 'Unmute for me' : 'Mute for me'}</button>
          <button className="report" onClick={props.onReport}>
            {props.canRemove ? 'Remove' : 'Report'}
          </button>
        </p>
      )}
    </figure>
  );
});
