import { REACTIONS } from './reactions';
import type { UseReactionsResult } from './useReactions';

/** The six buttons, and the counts of the last minute. */
export function ReactionBar({ reactions, onError }: { reactions: UseReactionsResult; onError: (err: Error) => void }) {
  return (
    <div className="reaction-bar">
      <div role="group" aria-label="Reactions">
        {REACTIONS.map((r) => (
          <button
            key={r.code}
            aria-label={r.label}
            title={r.label}
            disabled={!reactions.canSend}
            onClick={() => reactions.send(r.code).catch(onError)}
          >
            {r.emoji}
          </button>
        ))}
      </div>
      <p className="counts" aria-live="polite">
        {reactions.counts.length === 0
          ? 'No reactions in the last minute'
          : reactions.counts.map(({ reaction, count }) => (
              <span key={reaction.code} title={reaction.label}>
                {reaction.emoji} {count}
              </span>
            ))}
      </p>
    </div>
  );
}

/** The emoji floating over one tile. Separate from the video, so a burst of reactions does not redraw it. */
export function FloatLayer({ items, done }: { items: UseReactionsResult['floating']; done: (id: number) => void }) {
  return (
    <div className="float-layer" aria-hidden="true">
      {items.map((f) => (
        <span key={f.id} className="float" style={{ left: `${15 + ((f.id * 37) % 70)}%` }} onAnimationEnd={() => done(f.id)}>
          {f.reaction.emoji}
        </span>
      ))}
    </div>
  );
}
