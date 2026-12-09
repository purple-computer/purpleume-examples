'use client';

import { useEffect, useRef, useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import {
  RoomAudio,
  RoomProvider,
  VideoTrack,
  useCamera,
  useMicrophone,
  usePlaybackBlocked,
  useRemoteParticipants,
  useRoom,
  useRoomEvent,
} from '@purpleume/react';
import type { TrackState } from '@purpleume/react';

import styles from './call.module.css';

/** How a call ended without the user pressing Hang up or Report. */
export type CallEnd =
  | { kind: 'peer_left' } // the other person hung up or closed the page
  | { kind: 'peer_removed' } // the other person was removed (reported, or by moderation)
  | { kind: 'removed' } // the user was removed from the call
  | { kind: 'failed'; message: string }; // could not join, or the connection was lost for good

export type VideoCallProps = {
  /**
   * Fetches a connection token for this call from your server. Called to join
   * and again when a reconnect needs a fresh token.
   */
  getToken: () => Promise<string>;
  /** The other person's name, as your app shows it. */
  peerName: string;
  /** The user pressed Hang up. The component has already left the room. */
  onHangUp: () => void;
  /** The user confirmed a report. Remove the other person on your server here; the component leaves the room when this is done. */
  onReport: () => void | Promise<void>;
  /** The call ended in another way. The component has already left the room or is leaving. */
  onEnded: (end: CallEnd) => void;
};

// purpleume:excerpt start
/**
 * The call screen: the other person's video, your own preview, mute buttons,
 * Hang up and Report. It joins when it is mounted and leaves when it is
 * unmounted, so your app can end the call by no longer rendering it.
 */
export function VideoCall(props: VideoCallProps) {
  const ended = useRef(false);
  // Report each end once: the room and the buttons can both see it.
  const end = (e: CallEnd) => {
    if (ended.current) return;
    ended.current = true;
    props.onEnded(e);
  };

  return (
    <RoomProvider
      getToken={props.getToken}
      onError={(err) => end({ kind: 'failed', message: describe(err) })}
      onDisconnected={(reason, err) => {
        if (reason === 'client_initiated') return;
        // The room was closed because your purpleUMe account reached its
        // spending limit (describe() words it).
        if (spendingLimit(err)) return end({ kind: 'failed', message: describe(err) });
        // kicked: the server removed us (a report, or moderation).
        end(reason === 'kicked' ? { kind: 'removed' } : { kind: 'failed', message: err ? describe(err) : reason });
      }}
    >
      <InCall {...props} done={ended} onEnded={end} />
      <RoomAudio />
    </RoomProvider>
  );
}
// purpleume:excerpt end

function InCall({ peerName, onHangUp, onReport, onEnded, done }: VideoCallProps & { done: { current: boolean } }) {
  const { state, disconnect } = useRoom();
  const peer = useRemoteParticipants()[0];
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const [confirmReport, setConfirmReport] = useState(false);

  // Turn the camera and the microphone on once joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    // A refusal is shown below from camera.error and microphone.error.
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  useRoomEvent('participantLeft', ({ reason }) => {
    // replaced: the same person joined again from another device.
    // reconnect: we were away for a moment; they may come back.
    if (reason === 'replaced' || reason === 'reconnect') return;
    onEnded(reason === 'kicked' || reason === 'banned' || reason === 'moderation' ? { kind: 'peer_removed' } : { kind: 'peer_left' });
  });

  async function hangUp() {
    done.current = true;
    await disconnect();
    onHangUp();
  }

  async function report() {
    done.current = true;
    // Report first: the server removes the other person while they are still
    // in the call, so they cannot just stay in the room.
    try {
      await onReport();
    } finally {
      await disconnect();
    }
  }

  const status =
    state === 'connecting' || state === 'idle'
      ? 'Connecting...'
      : state === 'reconnecting'
        ? 'Reconnecting...'
        : !peer
          ? `Waiting for ${peerName}...`
          : '';
  const deviceError = camera.error ?? microphone.error;
  // The account's moderation is paused (the Free plan's monthly limit, or a
  // sign-up under review): no video is analysed until it resumes.
  const moderationPaused = peer?.camera?.moderation === 'paused' || camera.track?.moderation === 'paused';
  // Someone muted your track through the REST API. Only the server can lift
  // that mute, so the buttons do not pretend to.
  const mutedByServer = [microphone.mutedByServer && 'microphone', camera.mutedByServer && 'camera'].filter(Boolean).join(' and ');

  return (
    <section className={styles.call} aria-label={`Call with ${peerName}`}>
      <div className={styles.remote}>
        <VideoTrack track={peer?.camera?.muted ? undefined : peer?.camera} className={styles.video} data-testid="remote-video" />
        {peer && !peer.camera && <p className={styles.center}>{peerName} has the camera off</p>}
        <Concealed track={peer?.camera} text="Video hidden by moderation" />
        <p className={styles.name}>{peerName}</p>
        {status && <p className={styles.center} role="status">{status}</p>}
      </div>

      <div className={styles.self}>
        <VideoTrack track={camera.track} className={styles.video} data-testid="local-video" />
        {!camera.track && <p className={styles.center}>Camera off</p>}
        <Concealed track={camera.track} text="Your video is hidden by moderation" />
      </div>

      {deviceError && <p className={styles.error} role="alert">Camera or microphone: {describe(deviceError)}</p>}
      {moderationPaused && (
        <p className={styles.notice} role="status">
          Moderation is paused, so video in this call is not being checked right now.
        </p>
      )}
      {mutedByServer && (
        <p className={styles.notice} role="status">
          Your {mutedByServer} {mutedByServer.includes(' and ') ? 'are' : 'is'} muted by the app, and only the app can turn {mutedByServer.includes(' and ') ? 'them' : 'it'} back on.
        </p>
      )}

      <div className={styles.controls}>
        <button type="button" aria-pressed={!microphone.enabled} disabled={microphone.pending || microphone.mutedByServer} onClick={() => void microphone.toggle()}>
          {microphone.enabled ? 'Mute' : 'Unmute'}
        </button>
        <button type="button" aria-pressed={!camera.enabled} disabled={camera.pending || camera.mutedByServer} onClick={() => void camera.toggle()}>
          {camera.enabled ? 'Camera off' : 'Camera on'}
        </button>
        {playback.blocked && (
          // Some browsers do not play sound until the user clicks something.
          <button type="button" onClick={() => void playback.resume()}>
            Turn on the sound
          </button>
        )}
        <button type="button" className={styles.hangUp} onClick={() => void hangUp()}>
          Hang up
        </button>
        {confirmReport ? (
          <span className={styles.confirm}>
            Report {peerName} and end the call?{' '}
            <button type="button" className={styles.danger} onClick={() => void report()}>
              Report
            </button>{' '}
            <button type="button" onClick={() => setConfirmReport(false)}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" className={styles.report} onClick={() => setConfirmReport(true)}>
            Report
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * Words over a video that moderation flagged. The SDK itself blurs it or
 * shows black (VideoTrack does that); this only says why.
 */
function Concealed({ track, text }: { track: TrackState | undefined; text: string }) {
  if (track?.moderation !== 'flagged') return null;
  return (
    <p className={styles.concealed} role="status">
      {text}
    </p>
  );
}

function describe(err: Error): string {
  if (spendingLimit(err)) return 'this app reached its monthly spending limit. Try again later.';
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
function spendingLimit(err: unknown): err is PurpleumeError {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}
