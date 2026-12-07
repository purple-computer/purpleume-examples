'use client';

import styles from './call.module.css';

export type IncomingCallProps = {
  /** The caller's name, as your app shows it. */
  callerName: string;
  /** A picture of the caller, if your app has one. */
  photoUrl?: string;
  onAccept: () => void;
  onDecline: () => void;
};

/** "Alex is calling you": Accept or Decline. */
export function IncomingCall({ callerName, photoUrl, onAccept, onDecline }: IncomingCallProps) {
  return (
    <section className={styles.ringing} role="alertdialog" aria-label={`Video call from ${callerName}`}>
      <Avatar name={callerName} photoUrl={photoUrl} pulse />
      <p className={styles.title}>{callerName}</p>
      <p>is calling you</p>
      <div className={styles.controls}>
        <button type="button" className={styles.hangUp} onClick={onDecline}>
          Decline
        </button>
        <button type="button" className={styles.accept} onClick={onAccept}>
          Accept
        </button>
      </div>
      <p className={styles.small}>Video is checked automatically, and you can report the call at any time.</p>
    </section>
  );
}

export type OutgoingCallProps = {
  /** The name of the person being called. */
  calleeName: string;
  photoUrl?: string;
  onCancel: () => void;
};

/** "Calling Sam...", with Cancel. */
export function OutgoingCall({ calleeName, photoUrl, onCancel }: OutgoingCallProps) {
  return (
    <section className={styles.ringing} aria-label={`Calling ${calleeName}`}>
      <Avatar name={calleeName} photoUrl={photoUrl} pulse />
      <p className={styles.title}>{calleeName}</p>
      <p role="status">Calling...</p>
      <div className={styles.controls}>
        <button type="button" className={styles.hangUp} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}

function Avatar({ name, photoUrl, pulse }: { name: string; photoUrl?: string; pulse?: boolean }) {
  return (
    <div className={`${styles.avatar} ${pulse ? styles.pulse : ''}`} aria-hidden>
      {photoUrl ? <img src={photoUrl} alt="" /> : name.slice(0, 1).toUpperCase()}
    </div>
  );
}
