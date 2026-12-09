'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider, useLocalParticipant, useMessages, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, useRoomEvent, type ParticipantState } from '@purpleume/react';

import { parseStageMessage, raisedHands, roleOf, sendWithRetry, split, TOPIC, topicOf } from '@/lib/stage';

import { post } from '../../post';
import * as actions from './actions';

export function Talk({ id, isHost, topic, name }: { id: string; isHost: boolean; topic: string; name: string | null }) {
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('');
  // A stage invitation from the host, and a counter that gives RoomProvider a
  // new key: joining the stage, or going back to the audience, is a new
  // connection with a new token.
  const [invitation, setInvitation] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const getToken = useMemo(() => async () => (await post<{ token: string }>(`/api/talks/${id}/token`, { invite: invitation, topic })).token, [id, invitation, topic]);

  if (!isHost && !name) return <NameForm />;
  if (!joined) {
    return (
      <section>
        <p>{isHost ? 'You are the host: you speak, and you bring listeners onto the stage.' : `Hello ${name}. You join as a listener; raise your hand to ask to speak.`}</p>
        <button id="join" onClick={() => setJoined(true)}>
          {isHost ? 'Open the talk' : 'Listen'}
        </button>
        <p role="status" id="status">
          {status}
        </p>
      </section>
    );
  }
  return (
    <RoomProvider
      key={generation}
      getToken={getToken}
      options={{ messages: true }}
      onError={(e) => (setJoined(false), setStatus(e.message))}
      onDisconnected={(reason) => {
        setJoined(false);
        setInvitation(null);
        setStatus(reason === 'kicked' ? 'The host removed you from this talk.' : reason === 'client_initiated' ? 'You left the talk.' : `The talk ended for you: ${reason}`);
      }}
    >
      <Stage
        id={id}
        isHost={isHost}
        onStage={(inv) => (setInvitation(inv), setGeneration((g) => g + 1))}
        onAudience={() => (setInvitation(null), setGeneration((g) => g + 1))}
      />
      <RoomAudio />
    </RoomProvider>
  );
}

function NameForm() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await post('/api/listener', { name: new FormData(e.currentTarget).get('name') });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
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

function Stage({ id, isHost, onStage, onAudience }: { id: string; isHost: boolean; onStage: (invite: string) => void; onAudience: () => void }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const me = useLocalParticipant();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const hands = useMessages(TOPIC.hand);
  const [pending, setPending] = useState<string | null>(null);
  const [hand, setHand] = useState(false);
  const [note, setNote] = useState('');
  const role = roleOf(me?.metadata);
  const started = useRef(false);

  // On the stage: publish the microphone once connected.
  useEffect(() => {
    if (state !== 'connected' || started.current || role === 'listener') return;
    started.current = true;
    microphone.start().catch(() => {});
  }, [state, role, microphone]);

  // Stage changes come from the server (no sender) to this listener only.
  useRoomEvent('message', (m) => {
    if (m.topic !== TOPIC.stage || m.from) return;
    const msg = parseStageMessage(m.payload);
    if (msg?.type === 'invite') setPending(msg.invite);
    if (msg?.type === 'audience' && role === 'speaker') onAudience();
  });

  async function raise() {
    try {
      await sendWithRetry(() => hands.send(hand ? 'down' : 'up', { to: ['host'] }));
      setHand(!hand);
    } catch (err) {
      setNote(`Not sent: ${(err as Error).message}`);
    }
  }
  async function run(what: string, action: () => Promise<actions.Result>) {
    const result = await action();
    setNote(result.ok ? what : result.error);
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  const { stage, audience } = split(participants);
  const host = participants.find((p) => p.identity === 'host');
  const up = raisedHands(
    hands.messages.flatMap((m) => (m.from ? [{ ...m.from, payload: m.payload }] : [])),
    new Map(audience.map((p) => [p.identity, p.sid])),
  );
  const nameOf = (identity: string) => participants.find((p) => p.identity === identity)?.name ?? identity;
  return (
    <section>
      <h1 id="topic">{topicOf(host?.metadata) || 'Waiting for the host...'}</h1>
      <p className="controls">
        <span id="my-role">{role === 'host' ? 'You are hosting' : role === 'speaker' ? 'You are on the stage' : 'You are listening'}</span>
        {role !== 'listener' && (
          <button id="mute" disabled={!microphone.track || microphone.mutedByServer} onClick={() => void microphone.setMuted(!microphone.muted).catch(() => {})}>
            {microphone.muted ? 'Unmute' : 'Mute'}
          </button>
        )}
        {role === 'listener' && (
          <button id="hand" onClick={() => void raise()}>
            {hand ? 'Lower hand' : 'Raise hand'}
          </button>
        )}
        {role === 'speaker' && (
          <button id="step-down" onClick={onAudience}>
            Leave the stage
          </button>
        )}
        <button id="leave" onClick={() => void disconnect()}>
          Leave
        </button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        {state === 'reconnecting' && <span>Reconnecting...</span>}
      </p>
      {pending && role === 'listener' && (
        <p className="notice" id="invited">
          The host invites you to speak.{' '}
          <button id="accept" onClick={() => onStage(pending)}>
            Join the stage
          </button>{' '}
          <button onClick={() => setPending(null)}>Not now</button>
        </p>
      )}
      {microphone.mutedByServer && <p className="notice" id="server-muted">The host muted your microphone.</p>}
      <section className="panel">
        <h2>Stage</h2>
        <ul className="stage" id="stage">
          {stage.map((p) => (
            <Speaker key={p.identity} p={p} isHost={isHost} onMute={(muted) => run(muted ? 'muted' : 'unmuted', () => actions.mute(id, p.identity, muted))} onAudience={() => run('moved to the audience', () => actions.toAudience(id, p.identity))} />
          ))}
        </ul>
      </section>
      <section className="panel">
        <h2>
          Audience: <span id="listeners">{audience.length}</span> listening
        </h2>
        {isHost && (
          <>
            <h3>Raised hands</h3>
            <ul className="people" id="hands">
              {up.map((identity) => (
                <li key={identity}>
                  {nameOf(identity)}{' '}
                  <button data-invite={identity} onClick={() => void run(`invited ${nameOf(identity)}`, () => actions.invite(id, identity))}>
                    Invite to stage
                  </button>
                </li>
              ))}
            </ul>
            <h3>Everyone listening</h3>
            <ul className="people" id="audience">
              {audience.map((p) => (
                <li key={p.identity} data-identity={p.identity}>
                  {p.name ?? p.identity}{' '}
                  <button data-action="remove" onClick={() => void run(`removed ${p.name}`, () => actions.remove(id, p.identity, false))}>
                    Remove
                  </button>
                  <button data-action="ban" onClick={() => void run(`removed and banned ${p.name}`, () => actions.remove(id, p.identity, true))}>
                    Ban
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <p role="status" id="note">
        {note}
      </p>
    </section>
  );
}

function Speaker({ p, isHost, onMute, onAudience }: { p: ParticipantState; isHost: boolean; onMute: (muted: boolean) => void; onAudience: () => void }) {
  const muted = !p.microphone || p.microphone.muted;
  return (
    <li className={`speaker${muted ? ' muted' : ''}`} data-identity={p.identity}>
      <span className="avatar">{(p.name ?? p.identity).slice(0, 1).toUpperCase()}</span>
      <span className="caption">
        {p.name ?? p.identity}
        {p.isLocal ? ' (you)' : ''}
        {muted ? ' (muted)' : ''}
      </span>
      {isHost && roleOf(p.metadata) === 'speaker' && (
        <span>
          <button data-action="mute" onClick={() => onMute(true)}>
            Mute
          </button>
          <button data-action="unmute" onClick={() => onMute(false)}>
            Unmute
          </button>
          <button data-action="audience" onClick={onAudience}>
            To audience
          </button>
        </span>
      )}
    </li>
  );
}
