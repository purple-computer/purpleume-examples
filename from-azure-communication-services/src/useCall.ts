import { useEffect, useReducer, useState } from 'react';
import { Room, type DisconnectReason, type RemoteParticipant } from '@purpleume/rtc';

import { tokenSource, type Session } from './session';

export type CallState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface LogLine {
  id: number;
  /** The ACS Calling SDK event this replaces, for the side-by-side log. */
  was: string;
  now: string;
  text: string;
}

export interface CurrentCall {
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
    // Was:
    //   const credential = new AzureCommunicationTokenCredential({ token, refreshProactively: true, tokenRefresher });
    //   const callAgent = await new CallClient().createCallAgent(credential, { displayName });
    //   const call = callAgent.join({ roomId }, { videoOptions: { localVideoStreams: [stream] } });
    // The room and the display name are in the token; getToken is the tokenRefresher.
    p = getToken().then((token) => Room.connect(token, { getToken }));
    connections.set(session, p);
  }
  return p;
}

/**
 * The part of an ACS app that joined a room call and kept its participants and
 * state, on @purpleume/rtc. A room reports everyone's tracks itself, so the
 * listeners on each participant and on each video stream are gone.
 */
export function useCall(session: Session): CurrentCall {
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
        // Was: call.on('remoteParticipantsUpdated', ({ added, removed }) => ...)
        const onJoined = ({ participant }: { participant: RemoteParticipant }) => {
          list();
          add('remoteParticipantsUpdated', 'participantJoined', `${label(participant)} joined`);
        };
        const onLeft = ({ participant, reason }: { participant: RemoteParticipant; reason?: string }) => {
          list();
          add('remoteParticipantsUpdated', 'participantLeft', `${label(participant)} left (${reason ?? 'left'})`);
        };
        // Was: participant.on('videoStreamsUpdated') on every participant, then
        // stream.on('isAvailableChanged') on every stream, before rendering.
        const onSubscribed = ({ participant, track }: { participant: RemoteParticipant; track: { kind: string } }) => {
          bump();
          if (track.kind === 'video') add('isAvailableChanged', 'trackSubscribed', `${label(participant)}: video on`);
        };
        const onUnsubscribed = ({ participant, track }: { participant: RemoteParticipant; track: { kind: string } }) => {
          bump();
          if (track.kind === 'video') add('isAvailableChanged', 'trackUnsubscribed', `${label(participant)}: video off`);
        };
        // Was: 'isMutedChanged' on every participant.
        const onMuted = ({ participant, muted }: { participant: { identity: string; name?: string }; muted: boolean }) => {
          bump();
          add('isMutedChanged', 'trackMuted', `${label(participant)} ${muted ? 'muted' : 'unmuted'}`);
        };
        // Was: call.on('stateChanged') and call.callEndReason.
        const onReconnecting = () => setState('reconnecting');
        const onReconnected = () => setState('connected');
        const onDisconnected = ({ reason }: { reason: DisconnectReason }) => {
          setDisconnectReason(reason);
          setState('disconnected');
        };
        const onBlocked = () => setPlaybackBlocked(true);
        r.on('participantJoined', onJoined).on('participantLeft', onLeft);
        r.on('trackSubscribed', onSubscribed).on('trackUnsubscribed', onUnsubscribed).on('trackPublished', bump).on('trackUnpublished', bump);
        r.on('trackMuted', onMuted).on('reconnecting', onReconnecting).on('reconnected', onReconnected);
        r.on('disconnected', onDisconnected).on('playbackBlocked', onBlocked);
        detach = () => {
          r.off('participantJoined', onJoined).off('participantLeft', onLeft);
          r.off('trackSubscribed', onSubscribed).off('trackUnsubscribed', onUnsubscribed).off('trackPublished', bump).off('trackUnpublished', bump);
          r.off('trackMuted', onMuted).off('reconnecting', onReconnecting).off('reconnected', onReconnected);
          r.off('disconnected', onDisconnected).off('playbackBlocked', onBlocked);
        };
        // People who were there before you: room.remoteParticipants, as call.remoteParticipants before.
        list();
        setRoom(r);
        setState(r.state === 'reconnecting' ? 'reconnecting' : 'connected');
        // Was: new LocalVideoStream(camera) in the join options, or call.startVideo(stream).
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
      // Was: call.hangUp() and callAgent.dispose() in the cleanup. Wait a tick in case React mounts again.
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

