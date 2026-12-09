'use client';

import { useEffect } from 'react';
import { useMessages } from '@purpleume/react';

/**
 * Calls `handler` with each message of `topic` that the server sent. Messages
 * from participants carry `from` and are ignored: any participant could send
 * on any topic, so only the server's count.
 */
export function useServerMessage(topic: string, handler: (data: unknown) => void): void {
  const { messages } = useMessages(topic);
  const last = messages.at(-1);
  useEffect(() => {
    if (!last || last.from) return;
    try {
      handler(JSON.parse(last.payload));
    } catch {
      // not JSON: not ours
    }
    // Only a new message should run the handler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last]);
}
