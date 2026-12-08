'use client';

// Pieces shared by the teacher's and the students' pages.
import { useEffect, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { ConnectOptions, LocalParticipant, RemoteParticipant, RoomEventName, Track, TrackPublication } from '@purpleume/rtc';

/** The room object changes in place. These are the events after which the page has something new to show. */
export const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
  'messagesState',
];

export type Line = { who: string; text: string; mine: boolean };

export async function post(path: string, body?: unknown): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** With getToken, the SDK can fetch a new token when it has to reconnect. */
export async function getToken(): Promise<string> {
  const res = await post('/api/token');
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body.token;
}

/**
 * Connects to one room at a time. Two connections with the same identity
 * replace each other, so a join waits until the one before it has connected
 * (or failed), and a room that is no longer wanted by then is left before the
 * next join starts. React runs effects twice in development, which starts two
 * joins at once.
 */
export class ConnectQueue {
  private last: Promise<unknown> = Promise.resolve();

  /** The room, or null when `wanted()` turned false meanwhile. */
  connect(options: ConnectOptions, wanted: () => boolean): Promise<Room | null> {
    const run = this.last.then(async () => {
      if (!wanted()) return null;
      const room = await Room.connect(await getToken(), { ...options, getToken });
      if (wanted()) return room;
      await room.disconnect();
      return null;
    });
    this.last = run.catch(() => null);
    return run;
  }
}

export function message(err: unknown): string {
  if (err instanceof PurpleumeError) return `${err.code}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

/** The words next to a video that purpleUMe blurred or blacked out by itself. */
function concealed(publication: TrackPublication | undefined, isLocal: boolean): string {
  if (publication?.moderation !== 'flagged') return '';
  return isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation';
}

/**
 * The account's moderation is paused (the Free plan's monthly limit, or a
 * sign-up under review): no video is analysed until it resumes. See the README.
 */
function moderationPaused(room: Room): boolean {
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.some((p) => p.getPublication('camera')?.moderation === 'paused' || p.getPublication('screen')?.moderation === 'paused');
}

/** A notice while the account's moderation is paused. */
export function PausedNotice({ room }: { room: Room | null }) {
  if (!room || !moderationPaused(room)) return null;
  return (
    <p role="status" className="paused">
      Moderation is paused, so video in this class is not being checked right now.
    </p>
  );
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

export const MUTED_BY_TEACHER = 'The teacher has muted your microphone.';

/**
 * Mutes or unmutes your microphone. Returns what to tell the user when it did
 * not work, or an empty string.
 */
export async function toggleMicrophone(room: Room): Promise<string> {
  const mic = room.localParticipant.getPublication('microphone');
  if (!mic) return '';
  try {
    await room.localParticipant.setMuted('microphone', !mic.muted);
    return '';
  } catch (err) {
    // The server has muted the microphone (the teacher stopped you speaking):
    // only the server can lift that, so unmuting is refused.
    if (err instanceof PurpleumeError && err.code === 'forbidden') return MUTED_BY_TEACHER;
    return `Microphone: ${message(err)}`;
  }
}

/** One participant's camera (or screen share), with their microphone when they are not you. */
export function Tile({
  participant,
  label,
  source = 'camera',
  withAudio = true,
}: {
  participant: LocalParticipant | RemoteParticipant | undefined;
  label: string;
  source?: 'camera' | 'screen';
  withAudio?: boolean;
}) {
  const video = participant?.getPublication(source);
  const microphone = participant?.getPublication('microphone');
  // Your own microphone tells whether the server muted it.
  const mutedByServer = participant?.isLocal === true && participant.getPublication('microphone')?.mutedByServer === true;
  return (
    <figure data-source={source} data-identity={participant?.identity}>
      {video?.track && !video.muted ? <Media track={video.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {withAudio && participant && !participant.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>
        {label}
        {mutedByServer ? ' (muted by the teacher)' : microphone?.muted && ' (muted)'}
        {concealed(video, participant?.isLocal ?? false)}
      </figcaption>
    </figure>
  );
}

export function Media({ track }: { track: Track }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);

  return track.kind === 'video' ? <video ref={ref} playsInline muted /> : <audio ref={ref} />;
}

export function ChatBox({ lines, canSend, onSend }: { lines: Line[]; canSend: boolean; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <section className="chat" aria-label="Chat">
      <ol>
        {lines.map((line, i) => (
          // Text is rendered as text: React escapes it.
          <li key={i} className={line.mine ? 'mine' : undefined}>
            <b>{line.who}:</b> {line.text}
          </li>
        ))}
      </ol>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSend(text.slice(0, 500));
          setText('');
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Type a message" disabled={!canSend} aria-label="Message" />{' '}
        <button disabled={!canSend || !text.trim()}>Send</button>
      </form>
    </section>
  );
}
