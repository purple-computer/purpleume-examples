'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import type { Room } from '@purpleume/rtc';

import { ChatBox, ConnectQueue, message, MUTED_BY_TEACHER, PausedNotice, post, REFRESH_ON, spendingLimit, Tile, toggleMicrophone } from './media';
import type { Line } from './media';

type Phase = 'connecting' | 'in-class' | 'stopped';

const TEACHER = 'teacher';

const SPENDING_LIMIT_NOTE = 'The class is not available right now: this site reached its monthly spending limit. Try again later.';

export function Student({ name, onLeft }: { name: string; onLeft: (why: string) => void }) {
  const [phase, setPhase] = useState<Phase>('connecting');
  const [note, setNote] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [hand, setHand] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  // Every join and leave gets a new number. Work started for an older number
  // stops as soon as it notices.
  const generation = useRef(0);
  const current = useRef<Room | null>(null);
  const queue = useRef(new ConnectQueue());

  async function hangUp(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    if (r) await r.disconnect();
  }

  /**
   * Joins the class with a new token. The token says whether this student may
   * publish: to start or stop speaking, the page joins again.
   */
  async function join(why: string): Promise<void> {
    const gen = ++generation.current;
    await hangUp();
    setPhase('connecting');
    setNote(why);

    let r: Room | null;
    try {
      r = await queue.current.connect({ messages: true }, () => gen === generation.current);
    } catch (err) {
      if (gen !== generation.current) return;
      setPhase('stopped');
      if (spendingLimit(err)) return setNote(SPENDING_LIMIT_NOTE);
      const text = message(err);
      if (text.includes('has ended')) return onLeft('The class has ended.');
      return setNote(`Could not connect: ${text}`);
    }
    // Left again already: a newer join or the page's cleanup came first.
    if (!r) return;
    current.current = r;
    setRoom(r);
    setHand(false);

    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('message', ({ payload, topic, from, participant }) => {
      if (topic === 'speak') {
        // Only the server may say this; it sends without `from`. The token is
        // what really decides: a page that rejoins without permission gets a
        // token without the publish grant.
        if (!from) void join(speakNote(payload));
        return;
      }
      if (topic === 'chat' && from) {
        const who = from.identity === TEACHER ? 'Teacher' : (participant?.name ?? 'A student');
        setLines((l) => [...l, { who, text: payload, mine: false }]);
      }
    });
    let messagesWereOpen = r.messagesState === 'open';
    r.on('messagesState', ({ state }) => {
      // Messages that arrive while they reconnect are lost. Ask the server
      // whether the teacher changed anything meanwhile.
      if (state === 'open' && messagesWereOpen) void checkPermission(gen);
      if (state === 'open') messagesWereOpen = true;
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation.current) return;
      current.current = null;
      setRoom(null);
      if (reason === 'room_closed') return onLeft('The class has ended.');
      setPhase('stopped');
      if (spendingLimit(error)) return setNote(SPENDING_LIMIT_NOTE);
      if (reason === 'kicked') return setNote('You were removed from the class.');
      if (reason === 'replaced') return setNote('You opened the class in another window.');
      setNote(`Disconnected: ${reason}.`);
    });

    setPhase('in-class');
    if (r.localParticipant.permissions.canPublish) {
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        if (gen === generation.current) setNote(`Camera or microphone: ${message(err)}`);
      }
      refresh();
    }
  }

  async function checkPermission(gen: number): Promise<void> {
    const res = await fetch('/api/me');
    if (gen !== generation.current || !res.ok) return;
    const { role, allowed } = await res.json();
    if (role !== 'student') return;
    const canPublish = current.current?.localParticipant.permissions.canPublish ?? false;
    if (allowed !== canPublish) void join(speakNote(JSON.stringify({ allowed })));
  }

  async function raiseHand(raised: boolean): Promise<void> {
    try {
      await current.current?.sendMessage(JSON.stringify({ raised }), { topic: 'hand', to: TEACHER });
      setHand(raised);
    } catch (err) {
      setNote(`The teacher did not get it: ${message(err)}`);
    }
  }

  async function toggleMic(): Promise<void> {
    const r = current.current;
    const why = r ? await toggleMicrophone(r) : '';
    if (why) setNote(why);
    refresh();
  }

  async function leave(): Promise<void> {
    ++generation.current;
    await hangUp();
    await post('/api/leave');
    onLeft('You left the class.');
  }

  async function sendChat(text: string): Promise<void> {
    const r = current.current;
    if (!r || !text.trim()) return;
    try {
      await r.sendMessage(text, { topic: 'chat' });
      setLines((l) => [...l, { who: 'You', text, mine: true }]);
    } catch (err) {
      setNote(`The message was not sent: ${message(err)}`);
    }
  }

  useEffect(() => {
    void join('');
    return () => {
      ++generation.current;
      void current.current?.disconnect();
    };
  }, []);

  const teacher = room?.remoteParticipants.get(TEACHER);
  const me = room?.localParticipant;
  const canSpeak = me?.permissions.canPublish ?? false;
  const micMuted = me?.getPublication('microphone')?.muted ?? false;
  // The teacher pressed Stop speaking: the server muted the microphone, and the
  // page is about to join again without the right to publish.
  const mutedByTeacher = me?.getPublication('microphone')?.mutedByServer ?? false;
  useEffect(() => {
    if (!mutedByTeacher) setNote((n) => (n === MUTED_BY_TEACHER ? '' : n));
  }, [mutedByTeacher]);
  const others = room ? [...room.remoteParticipants.values()].filter((p) => p.identity !== TEACHER && p.publications.size > 0) : [];
  const screen = teacher?.getPublication('screen');

  return (
    <>
      <p role="status" className="status">
        {phase === 'connecting' && 'Connecting...'}
        {phase === 'in-class' && (room?.state === 'reconnecting' ? 'Reconnecting...' : teacher ? `In class as ${name}.` : 'Waiting for the teacher...')}
        {phase === 'stopped' && 'Not connected.'}
        {note && <span className="note"> {note}</span>}
      </p>

      <div className="controls">
        {phase === 'in-class' && !canSpeak && <button onClick={() => void raiseHand(!hand)}>{hand ? 'Lower hand' : 'Raise hand'}</button>}
        {phase === 'in-class' && canSpeak && (
          <button onClick={() => void toggleMic()} disabled={mutedByTeacher}>
            {mutedByTeacher ? 'Muted by the teacher' : micMuted ? 'Unmute' : 'Mute'}
          </button>
        )}
        {phase === 'stopped' && <button onClick={() => void join('')}>Join again</button>}
        <button onClick={() => void leave()}>Leave</button>
        {room && room.playbackBlockedElements.length > 0 && (
          // Some browsers do not play sound until the user clicks something.
          <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>
        )}
      </div>

      <PausedNotice room={room} />

      <div className="stage">
        <div className="main">
          {screen ? <Tile participant={teacher} label="Teacher's screen" source="screen" withAudio={false} /> : <Tile participant={teacher} label="Teacher" />}
        </div>
        <div className="side">
          {screen && <Tile participant={teacher} label="Teacher" />}
          {canSpeak && <Tile participant={me} label="You" />}
          {others.map((p) => (
            <Tile key={p.identity} participant={p} label={p.name ?? 'A student'} />
          ))}
        </div>
      </div>

      {room && <ChatBox lines={lines} canSend={room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages} onSend={sendChat} />}
    </>
  );
}

function speakNote(payload: string): string {
  try {
    return JSON.parse(payload).allowed === true ? 'The teacher let you speak.' : 'The teacher stopped you speaking.';
  } catch {
    return '';
  }
}
