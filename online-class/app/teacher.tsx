'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import type { RemoteParticipant, Room } from '@purpleume/rtc';

import { ChatBox, ConnectQueue, message, PausedNotice, post, REFRESH_ON, spendingLimit, Tile, toggleMicrophone } from './media';
import type { Line } from './media';

type Phase = 'connecting' | 'live' | 'stopped';

const SPENDING_LIMIT_NOTE =
  'The class was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.';

export function Teacher({ code, onEnded }: { code: string; onEnded: (why: string) => void }) {
  const [phase, setPhase] = useState<Phase>('connecting');
  const [note, setNote] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [hands, setHands] = useState<Set<string>>(new Set());
  // Students the teacher has just allowed, until their page has joined again
  // and published.
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  // Every join and the end of the class get a new number. A join that
  // finishes after a newer one started leaves again at once (React runs the
  // effect twice in development).
  const generation = useRef(0);
  const current = useRef<Room | null>(null);
  const queue = useRef(new ConnectQueue());

  const setIn = (set: Set<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };

  async function join(): Promise<void> {
    const gen = ++generation.current;
    setPhase('connecting');
    setNote('');
    let r: Room | null;
    try {
      r = await queue.current.connect({ messages: true }, () => gen === generation.current);
    } catch (err) {
      if (gen !== generation.current) return;
      setPhase('stopped');
      return setNote(spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`);
    }
    // Left again already: a newer join or the page's cleanup came first.
    if (!r) return;
    current.current = r;
    setRoom(r);
    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('participantLeft', ({ participant }) => {
      setHands((h) => setIn(h, participant.identity, false));
      setPending((p) => setIn(p, participant.identity, false));
    });
    r.on('trackPublished', ({ participant }) => setPending((p) => setIn(p, participant.identity, false)));
    r.on('message', ({ payload, topic, from, participant }) => {
      if (!from) return;
      if (topic === 'chat') setLines((l) => [...l, { who: participant?.name ?? 'A student', text: payload, mine: false }]);
      if (topic === 'hand') {
        let raised = false;
        try {
          raised = JSON.parse(payload).raised === true;
        } catch {
          // Not ours: ignore it.
        }
        setHands((h) => setIn(h, from.identity, raised));
      }
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation.current) return;
      current.current = null;
      setRoom(null);
      setPhase('stopped');
      if (spendingLimit(error)) return setNote(SPENDING_LIMIT_NOTE);
      setNote(reason === 'replaced' ? 'You opened the class in another window.' : `Disconnected: ${reason}.`);
    });
    setPhase('live');
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen === generation.current) setNote(`Camera or microphone: ${message(err)}`);
    }
    refresh();
  }

  async function shareScreen(): Promise<void> {
    const r = current.current;
    if (!r) return;
    try {
      // From the click handler: browsers open the picker only for a user action.
      await r.localParticipant.publishScreen({ contentHint: 'detail' });
    } catch (err) {
      setNote(`Screen share: ${message(err)}`);
    }
    refresh();
  }

  async function stopSharing(): Promise<void> {
    await current.current?.localParticipant.unpublish('screen');
    refresh();
  }

  async function toggleMic(): Promise<void> {
    const r = current.current;
    const why = r ? await toggleMicrophone(r) : '';
    if (why) setNote(why);
    refresh();
  }

  async function setSpeaking(student: RemoteParticipant, allowed: boolean): Promise<void> {
    const res = await post('/api/speak', { identity: student.identity, allowed });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setNote(body.error ?? `The server answered ${res.status}.`);
    setHands((h) => setIn(h, student.identity, false));
    setPending((p) => setIn(p, student.identity, allowed));
    setNote(body.delivered ? '' : `${student.name ?? 'The student'} did not get the message. Try again in a moment.`);
  }

  async function endClass(): Promise<void> {
    ++generation.current;
    const r = current.current;
    current.current = null;
    await post('/api/end');
    if (r) await r.disconnect();
    onEnded('You ended the class.');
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
    void join();
    return () => {
      ++generation.current;
      const r = current.current;
      current.current = null;
      void r?.disconnect();
    };
  }, []);

  const me = room?.localParticipant;
  const sharing = Boolean(me?.getPublication('screen'));
  const micMuted = me?.getPublication('microphone')?.muted ?? false;
  const students = room ? [...room.remoteParticipants.values()] : [];
  const speakers = students.filter((s) => s.publications.size > 0);
  const link = typeof window === 'undefined' ? '' : `${window.location.origin}/?code=${code}`;

  return (
    <>
      <p className="code">
        Class code <b data-testid="class-code">{code}</b>. Students join at <a href={link}>{link}</a>
      </p>
      <p role="status" className="status">
        {phase === 'connecting' && 'Connecting...'}
        {phase === 'live' && (room?.state === 'reconnecting' ? 'Reconnecting...' : `Live. ${students.length} student${students.length === 1 ? '' : 's'} in class.`)}
        {phase === 'stopped' && 'Not connected.'}
        {note && <span className="note"> {note}</span>}
      </p>

      <div className="controls">
        {phase === 'live' && !sharing && <button onClick={() => void shareScreen()}>Share screen</button>}
        {phase === 'live' && sharing && <button onClick={() => void stopSharing()}>Stop sharing</button>}
        {phase === 'live' && <button onClick={() => void toggleMic()}>{micMuted ? 'Unmute' : 'Mute'}</button>}
        {phase === 'stopped' && <button onClick={() => void join()}>Join again</button>}
        <button onClick={() => void endClass()}>End class</button>
        {room && room.playbackBlockedElements.length > 0 && (
          // Some browsers do not play sound until the user clicks something.
          <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>
        )}
      </div>

      <PausedNotice room={room} />

      <div className="stage">
        <div className="main">
          {sharing ? <Tile participant={me} label="Your screen" source="screen" /> : <Tile participant={me} label="You" />}
        </div>
        <div className="side">
          {sharing && <Tile participant={me} label="You" />}
          {speakers.map((s) => (
            <Tile key={s.identity} participant={s} label={s.name ?? 'A student'} />
          ))}
        </div>
      </div>

      <section className="students" aria-label="Students">
        <h2>Students</h2>
        {students.length === 0 && <p className="note">Nobody has joined yet. Give the students the class code.</p>}
        <ul>
          {students.map((s) => {
            const speaking = s.publications.size > 0 || pending.has(s.identity);
            return (
              <li key={s.identity} data-identity={s.identity}>
                {s.name ?? 'A student'}
                {hands.has(s.identity) && <span className="hand"> raised a hand</span>}
                {speaking ? (
                  <button onClick={() => void setSpeaking(s, false)}>Stop speaking</button>
                ) : (
                  <button onClick={() => void setSpeaking(s, true)}>Allow to speak</button>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {room && <ChatBox lines={lines} canSend={room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages} onSend={sendChat} />}
    </>
  );
}
