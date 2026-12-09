import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalParticipant, useMessages, useRoomEvent } from '@purpleume/react';

import { addFloating, Cooldown, COUNT_MS, countRecent, dropExpired, encodeReaction, parseReaction, TOPIC, type Floating } from './reactions';

export interface UseReactionsResult {
  /** The emoji on screen now. */
  readonly floating: readonly Floating[];
  /** How many of each reaction in the last minute. */
  readonly counts: ReturnType<typeof countRecent>;
  /** Messages are open, the token lets you send, and the server is not holding you back. */
  readonly canSend: boolean;
  /** Sends a reaction and floats it over your own tile at once. */
  readonly send: (code: string) => Promise<void>;
  /** Removes one emoji, when its animation has ended. */
  readonly done: (id: number) => void;
}

let nextId = 1;

export function useReactions(): UseReactionsResult {
  const me = useLocalParticipant()?.identity;
  // The hook of the "reactions" topic, used here to send; arrivals go
  // through useRoomEvent below, into short-lived state.
  const messages = useMessages(TOPIC, { limit: 1 });
  const [floating, setFloating] = useState<readonly Floating[]>([]);
  const [log, setLog] = useState<readonly { code: string; at: number }[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [pausedUntil, setPausedUntil] = useState(0);
  const received = useRef(new Cooldown());
  const sent = useRef(new Cooldown());

  const show = useCallback((identity: string, code: string, reaction: Floating['reaction']) => {
    const at = Date.now();
    setFloating((list) => addFloating(list, { id: nextId++, identity, reaction, at }));
    setLog((l) => [...l.filter((e) => at - e.at < COUNT_MS), { code, at }]);
  }, []);

  // purpleume:excerpt start
  useRoomEvent('message', ({ topic, payload, from }) => {
    if (topic !== TOPIC || !from) return;
    // Only the six codes of reactions.ts; the emoji comes from that table.
    const reaction = parseReaction(payload);
    // Drop a sender who reacts faster than the cooldown (a modified page).
    if (!reaction || !received.current.allow(from.identity)) return;
    show(from.identity, reaction.code, reaction);
  });
  // The server throttled this page: grey the buttons out for a while.
  useRoomEvent('rateLimited', ({ retryAfterMs }) => setPausedUntil(Date.now() + (retryAfterMs ?? 2000)));

  const send = useCallback(
    async (code: string) => {
      if (!me || !sent.current.allow(me)) return;
      await messages.send(encodeReaction(code));
      // Your own messages do not come back to you: float it here.
      show(me, code, parseReaction(encodeReaction(code))!);
    },
    [me, messages, show],
  );
  // purpleume:excerpt end

  // One timer for the whole list, not one per emoji: it drops what has
  // floated long enough (when animationend did not) and ages the counts.
  useEffect(() => {
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      setFloating((list) => dropExpired(list, at));
    }, 500);
    return () => clearInterval(t);
  }, []);

  const done = useCallback((id: number) => setFloating((list) => list.filter((f) => f.id !== id)), []);
  const counts = useMemo(() => countRecent(log, now), [log, now]);
  return { floating, counts, canSend: messages.canSend && now >= pausedUntil, send, done };
}
