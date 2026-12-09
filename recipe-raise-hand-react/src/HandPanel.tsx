import { useParticipants } from '@purpleume/react';

import type { UseHandsResult } from './useHands';

/** The queue in the order the hands went up; hosts get Lower and Lower all. */
export function HandPanel({ hands: h }: { hands: UseHandsResult }) {
  const participants = useParticipants();
  const names = new Map(participants.map((p) => [p.identity, p.name ?? p.identity]));

  return (
    <aside className="hands">
      <h2>Raised hands ({h.hands.length})</h2>
      {h.hands.length === 0 ? (
        <p className="empty">No hands up</p>
      ) : (
        <ol>
          {h.hands.map((hand) => (
            <li key={hand.identity} data-identity={hand.identity}>
              {/* Names as React children, never as HTML. */}
              <span>{names.get(hand.identity) ?? hand.identity}</span>
              {h.host && (
                <button onClick={() => void h.lowerFor(hand.identity).catch(() => {})} disabled={!h.canSend}>
                  Lower
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {h.host && h.hands.length > 1 && (
        <button onClick={() => void h.lowerAll().catch(() => {})} disabled={!h.canSend}>
          Lower all
        </button>
      )}
    </aside>
  );
}
