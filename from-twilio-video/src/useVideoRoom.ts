import { useEffect, useReducer, useState } from 'react';
import { Room, type DisconnectReason, type RemoteParticipant } from '@purpleume/rtc';

import { tokenSource, type Session } from './session';

export type CallState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface LogLine {
  id: number;
  /** The twilio-video event this replaces, for the side-by-side log. */
  was: string;
  now: string;
  text: string;
}

export interface VideoRoom {
  room: Room | null;
  participants: RemoteParticipant[];
  state: CallState;
  error: Error | null;
  disconnectReason: DisconnectReason | null;
  log: LogLine[];
  playbackBlocked: boolean;
  /** Bumped on every track change, for components that read publications. */
  version: number;
  leave: () => void;
}

// React StrictMode mounts, unmounts and mounts again in development. Each
// session connects once; leaving waits a moment, so a re-mount keeps the room.
const connections = new WeakMap<Session, Promise<Room>>();
const leaving = new WeakMap<Session, ReturnType<typeof setTimeout>>();
function connectOnce(session: Session): Promise<Room> {
  let p = connections.get(session);
  if (!p) {
    const getToken = tokenSource(session);
    // Was: Video.connect(token, { name: roomName, audio: true, video: { width: 1280 } }).
    // The room name is in the token; getToken replaces the code that fetched
    // a new token before the old one expired.
    p = getToken().then((token) => Room.connect(token, { getToken }));
    connections.set(session, p);
  }
  return p;
}

/**
 * The hook a twilio-video React app usually has (useRoom, useParticipants,
 * useRoomState in one), on @purpleume/rtc. The events are renamed; the
 * shape of the app stays.
 */
export function useVideoRoom(session: Session): VideoRoom {
  const [room, setRoom] = useState<Room | null>(null);
  const [participants, setParticipants] = useState<RemoteParticipant[]>([]);
  const [state, setState] = useState<CallState>('connecting');
  const [error, setError] = useState<Error | null>(null);
  const [disconnectReason, setDisconnectReason] = useState<DisconnectReason | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [version, bumpVersion] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    clearTimeout(leaving.get(session));
    let active = true;
    let detach = () => {};
    let n = 0;
    const bump = () => bumpVersion();
    const add = (was: string, now: string, text: string) => setLog((l) => [...l.slice(-49), { id: n++, was, now, text }]);
    const label = (p: { name?: string; identity: string }) => p.name ?? p.identity;

    connectOnce(session).then(
      (r) => {
        if (!active) return;
        const list = () => setParticipants([...r.remoteParticipants.values()]);
        // purpleume:excerpt start
        // Was: room.on('participantConnected', ...) and room.on('participantDisconnected', ...)
        const onJoined = ({ participant }: { participant: RemoteParticipant }) => {
          list();
          add('participantConnected', 'participantJoined', `${label(participant)} joined`);
        };
        const onLeft = ({ participant, reason }: { participant: RemoteParticipant; reason?: string }) => {
          list();
          add('participantDisconnected', 'participantLeft', `${label(participant)} left (${reason ?? 'left'})`);
        };
        // Was: participant.on('trackSubscribed', ...) on every participant.
        // Here the room reports the tracks of everyone, so there is nothing to
        // add when a participant joins and nothing to remove when they leave.
        const onSubscribed = ({ participant, track }: { participant: RemoteParticipant; track: { kind: string } }) => {
          bump();
          add('trackSubscribed', 'trackSubscribed', `${label(participant)}: ${track.kind}`);
        };
        // Was: trackDisabled and trackEnabled. One event, with `muted`.
        const onMuted = ({ participant, muted }: { participant: { identity: string; name?: string }; muted: boolean }) => {
          bump();
          add(muted ? 'trackDisabled' : 'trackEnabled', 'trackMuted', `${label(participant)} ${muted ? 'muted' : 'unmuted'}`);
        };
        const onReconnecting = () => setState('reconnecting');
        const onReconnected = () => setState('connected');
        const onDisconnected = ({ reason }: { reason: DisconnectReason }) => {
          setDisconnectReason(reason);
          setState('disconnected');
        };
        const onBlocked = () => setPlaybackBlocked(true);
        r.on('participantJoined', onJoined).on('participantLeft', onLeft);
        r.on('trackSubscribed', onSubscribed).on('trackUnsubscribed', bump).on('trackPublished', bump).on('trackUnpublished', bump);
        r.on('trackMuted', onMuted).on('reconnecting', onReconnecting).on('reconnected', onReconnected);
        r.on('disconnected', onDisconnected).on('playbackBlocked', onBlocked);
        // purpleume:excerpt end
        detach = () => {
          r.off('participantJoined', onJoined).off('participantLeft', onLeft);
          r.off('trackSubscribed', onSubscribed).off('trackUnsubscribed', bump).off('trackPublished', bump).off('trackUnpublished', bump);
          r.off('trackMuted', onMuted).off('reconnecting', onReconnecting).off('reconnected', onReconnected);
          r.off('disconnected', onDisconnected).off('playbackBlocked', onBlocked);
        };
        // People who were there before you: room.remoteParticipants, as room.participants before.
        list();
        setRoom(r);
        setState(r.state === 'reconnecting' ? 'reconnecting' : 'connected');
        // Was: the audio and video tracks passed to connect (or createLocalTracks).
        r.localParticipant.publishCamera({ width: 1280, height: 720 }).then(bump, (e: Error) => setError(e));
        r.localParticipant.publishMicrophone().then(bump, (e: Error) => setError(e));
      },
      (e: Error) => {
        if (!active) return;
        setError(e);
        setState('disconnected');
      },
    );

    return () => {
      active = false;
      detach();
      // Was: room.disconnect() in the cleanup. Wait a tick in case React mounts again.
      leaving.set(
        session,
        setTimeout(() => void connectOnce(session).then((r) => r.disconnect(), () => {})),
      );
    };
  }, [session]);

  const leave = () => {
    void connectOnce(session).then((r) => r.disconnect(), () => {});
  };

  return { room, participants, state, error, disconnectReason, log, playbackBlocked, version, leave };
}

