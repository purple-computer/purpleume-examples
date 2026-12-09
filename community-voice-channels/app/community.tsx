'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, type ParticipantState } from '@purpleume/react';

import type { Role } from '@/lib/channels';

import { post } from './post';
import { useSpeaking } from './speaking';

type Present = { identity: string; name: string; muted: boolean };
type ChannelView = { id: string; name: string; canSpeak: boolean; members: Present[] };
type Me = { identity: string; name: string; role: Role };

export function Community({ me }: { me: Me }) {
  const router = useRouter();
  const [channels, setChannels] = useState<ChannelView[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [deafened, setDeafened] = useState(false);
  const [status, setStatus] = useState('');

  // The sidebar: who is in each channel, from the server, every few seconds.
  const refresh = useCallback(async () => {
    const res = await fetch('/api/channels', { cache: 'no-store' });
    if (res.status === 401) return router.refresh();
    if (res.ok) setChannels((await res.json()).channels);
  }, [router]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 4000);
    return () => clearInterval(timer);
  }, [refresh]);

  const channel = channels.find((c) => c.id === current);
  const getToken = useMemo(() => async () => (await post<{ token: string }>(`/api/channels/${current}/token`, {})).token, [current]);

  function join(id: string) {
    if (id === current) return;
    setStatus('');
    setCurrent(id); // a new key on RoomProvider: leaves the old room, joins the new one
  }
  async function signOut() {
    setCurrent(null);
    await fetch('/api/session', { method: 'DELETE' });
    router.refresh();
  }

  return (
    <div className="app">
      <nav className="sidebar">
        <p>
          {me.name} {me.role === 'moderator' && <small>(moderator)</small>} <button onClick={() => void signOut()}>Sign out</button>
        </p>
        <h2>Voice channels</h2>
        {channels.map((c) => (
          <div key={c.id}>
            <button className={`channel${c.id === current ? ' current' : ''}`} data-channel={c.id} onClick={() => join(c.id)}>
              # {c.name} {!c.canSpeak && <small>listen only</small>}
            </button>
            <ul data-members={c.id}>
              {c.members.map((m) => (
                <li key={m.identity}>
                  {m.name}
                  {m.muted ? ' (muted)' : ''}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <main className="voice">
        {current && channel ? (
          <RoomProvider
            key={current}
            getToken={getToken}
            onError={(e) => (setCurrent(null), setStatus(e.message))}
            onDisconnected={(reason) => {
              setCurrent(null);
              // A remove ends with kicked; a ban with kicked or forbidden.
              setStatus(reason === 'kicked' || reason === 'forbidden' ? `A moderator removed you from ${channel.name}.` : reason === 'client_initiated' ? '' : `Disconnected: ${reason}`);
            }}
          >
            <Voice channel={channel} me={me} deafened={deafened} onDeafen={setDeafened} onLeave={() => setCurrent(null)} />
            <RoomAudio silent={deafened} />
          </RoomProvider>
        ) : (
          <p>Click a channel to join it.</p>
        )}
        <p role="status" id="status">
          {status}
        </p>
      </main>
    </div>
  );
}

function Voice(props: { channel: ChannelView; me: Me; deafened: boolean; onDeafen: (on: boolean) => void; onLeave: () => void }) {
  const { channel, me, deafened } = props;
  const { state } = useRoom();
  const participants = useParticipants();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const speakingNow = useSpeaking(participants);
  const [pushToTalk, setPushToTalk] = useState(false);
  const [note, setNote] = useState('');
  const started = useRef(false);

  // Speakers publish their microphone once connected; listen-only members do not.
  useEffect(() => {
    if (state !== 'connected' || started.current || !channel.canSpeak) return;
    started.current = true;
    microphone.start().catch(() => {});
  }, [state, channel.canSpeak, microphone]);

  // Push-to-talk: muted, and sending only while Space is held down (not while typing).
  const setMuted = microphone.setMuted;
  useEffect(() => {
    if (!pushToTalk || !microphone.track) return;
    void setMuted(true).catch(() => {});
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    const down = (e: KeyboardEvent) => e.code === 'Space' && !e.repeat && !typing(e) && (e.preventDefault(), void setMuted(false).catch(() => {}));
    const up = (e: KeyboardEvent) => e.code === 'Space' && !typing(e) && void setMuted(true).catch(() => {});
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [pushToTalk, microphone.track, setMuted]);

  async function deafen() {
    const on = !deafened;
    props.onDeafen(on);
    if (on && microphone.track) await setMuted(true).catch(() => {});
  }
  async function act(p: ParticipantState, action: string) {
    try {
      await post(`/api/channels/${channel.id}/moderate`, { identity: p.identity, action });
      setNote(`${action}: ${p.name ?? p.identity}`);
    } catch (err) {
      setNote((err as Error).message);
    }
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining {channel.name}...</p>;
  return (
    <section>
      <h1># {channel.name}</h1>
      <p className="controls">
        {channel.canSpeak && (
          <button id="mute" disabled={!microphone.track || microphone.mutedByServer || pushToTalk} onClick={() => void setMuted(!microphone.muted).catch(() => {})}>
            {microphone.muted ? 'Unmute' : 'Mute'}
          </button>
        )}
        <button id="deafen" onClick={() => void deafen()}>
          {deafened ? 'Undeafen' : 'Deafen'}
        </button>
        {channel.canSpeak && (
          <label className="inline">
            <input id="ptt" type="checkbox" checked={pushToTalk} onChange={(e) => setPushToTalk(e.target.checked)} /> Push to talk (hold Space)
          </label>
        )}
        <button id="leave" onClick={props.onLeave}>
          Leave channel
        </button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        {state === 'reconnecting' && <span>Reconnecting...</span>}
      </p>
      {!channel.canSpeak && <p className="notice">You are listening. Only moderators speak in this channel.</p>}
      {microphone.mutedByServer && (
        <p className="notice" id="server-muted">
          A moderator muted your microphone in this channel.
        </p>
      )}
      {microphone.error && <p role="alert">Microphone: {microphone.error.message}</p>}
      <ul className="people">
        {participants.map((p) => (
          <li key={p.identity} className="person" data-identity={p.identity} data-speaking={speakingNow.has(p.identity) ? '' : undefined}>
            <span className="avatar">{(p.name ?? p.identity).slice(0, 1).toUpperCase()}</span>
            <span className="caption">
              {p.name ?? p.identity}
              {p.isLocal ? ' (you)' : ''}
              {!p.microphone ? ' (listening)' : p.microphone.muted ? ' (muted)' : ''}
            </span>
            {me.role === 'moderator' && !p.isLocal && (
              <span className="mod">
                <button data-action="mute" onClick={() => void act(p, 'mute')}>
                  Mute
                </button>
                <button data-action="unmute" onClick={() => void act(p, 'unmute')}>
                  Unmute
                </button>
                <button data-action="remove" onClick={() => void act(p, 'remove')}>
                  Remove
                </button>
                <button data-action="ban" onClick={() => void act(p, 'ban')}>
                  Ban
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      <p role="status" id="note">
        {note}
      </p>
    </section>
  );
}
