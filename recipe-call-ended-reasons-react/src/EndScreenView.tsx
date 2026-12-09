import { endScreen } from './reasons';

interface Props {
  reason: string;
  why?: string;
  note: string | null;
  /** False after a refresh: the page no longer holds the seat to rejoin with. */
  canRejoin: boolean;
  onRejoin: () => void;
  onHome: () => void;
}

/** The end screen: a title, one sentence, and Rejoin only where it can work. */
export function EndScreenView({ reason, why, note, canRejoin, onRejoin, onHome }: Props) {
  const s = endScreen(reason, why, note);
  return (
    <section className="ended" data-reason={reason}>
      <h1>{s.title}</h1>
      {s.detail && <p>{s.detail}</p>}
      <p className="controls">
        {s.rejoin && canRejoin && <button onClick={onRejoin}>Rejoin</button>}
        <button onClick={onHome}>{s.rejoin && !canRejoin ? 'Join again' : 'Back to the start'}</button>
      </p>
    </section>
  );
}
