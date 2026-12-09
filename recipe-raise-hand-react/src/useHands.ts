import { useCallback, useEffect, useReducer, useRef } from 'react';
import { useLocalParticipant, useMessages, useRoomEvent } from '@purpleume/react';

import { handsReducer, isHost, parseHand, TOPIC, type Hand } from './hands';

export interface UseHandsResult {
  /** Raised hands, first raised first. */
  readonly hands: readonly Hand[];
  /** Your hand is up. */
  readonly raised: boolean;
  /** You may lower other people's hands. */
  readonly host: boolean;
  /** Messages are open and the token lets you send. */
  readonly canSend: boolean;
  readonly toggle: () => Promise<void>;
  readonly lowerFor: (identity: string) => Promise<void>;
  readonly lowerAll: () => Promise<void>;
}

const NO_HANDS: readonly Hand[] = [];

/** The hand queue of the room, the same on every page. */
export function useHands(): UseHandsResult {
  const me = useLocalParticipant()?.identity;
  // The hook of the "hand" topic, used here to send; arrivals go through
  // useRoomEvent below, into the reducer.
  const { state, canSend, send } = useMessages(TOPIC, { limit: 1 });
  const [hands, dispatch] = useReducer(handsReducer, NO_HANDS);
  const handsNow = useRef(hands);
  handsNow.current = hands;

  // purpleume:excerpt start
  useRoomEvent('message', (event) => {
    if (event.topic !== TOPIC) return;
    const m = parseHand(event.payload);
    if (m && 'hello' in m && event.from) {
      // A newcomer asks: if my hand is up, tell only them, with when it went up.
      const mine = handsNow.current.find((h) => h.identity === me);
      if (mine) void send(JSON.stringify({ up: true, since: mine.at }), { to: event.from.identity }).catch(() => {});
      return;
    }
    dispatch({ type: 'message', event });
  });
  // Someone who leaves takes their hand down, whatever the reason.
  useRoomEvent('participantLeft', ({ participant }) => dispatch({ type: 'lower', identity: participant.identity }));

  // Messages are not stored: each time they open (the first time, and again
  // after a lost connection), ask whoever has a hand up.
  useEffect(() => {
    if (state === 'open') void send(JSON.stringify({ hello: true })).catch(() => {});
  }, [state, send]);

  const raised = me !== undefined && hands.some((h) => h.identity === me);
  const toggle = useCallback(async () => {
    if (!me) return;
    await send(JSON.stringify({ up: !raised }));
    // Your own messages do not come back to you: update the queue here.
    dispatch(raised ? { type: 'lower', identity: me } : { type: 'raise', identity: me, at: Date.now() });
  }, [me, raised, send]);
  // purpleume:excerpt end

  const lowerFor = useCallback(
    async (identity: string) => {
      await send(JSON.stringify({ lower: identity }));
      dispatch({ type: 'lower', identity });
    },
    [send],
  );
  const lowerAll = useCallback(async () => {
    await send(JSON.stringify({ lowerAll: true }));
    dispatch({ type: 'clear' });
  }, [send]);

  return { hands, raised, host: isHost(me), canSend, toggle, lowerFor, lowerAll };
}
