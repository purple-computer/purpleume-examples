import { useEffect, useReducer, useState } from 'react';
import { useRoomEvent } from '@purpleume/react';

import { BACK_MS, bannerReducer, bannerText } from './connection';

// purpleume:excerpt start
// The SDK reconnects by itself and keeps the room, the listeners and the
// tracks. This banner only says what is happening: one line per attempt,
// then whether the session was resumed or joined again.
export function ConnectionBanner({ onLog }: { onLog: (text: string) => void }) {
  const [banner, dispatch] = useReducer(bannerReducer, { kind: 'none' });

  useRoomEvent('reconnecting', ({ attempt, delayMs }) => {
    dispatch({ type: 'reconnecting', attempt, delayMs });
    onLog(`reconnecting: attempt ${attempt} after ${Math.round(delayMs)} ms`);
  });
  useRoomEvent('reconnected', ({ resumed }) => {
    // resumed: same participant and track ids, the others saw nothing.
    // Not resumed: joined again as a new session, tracks republished.
    dispatch({ type: 'reconnected', resumed });
    onLog(`reconnected: ${resumed ? 'session resumed' : 'joined again as a new session'}`);
  });

  // Hide "back online" after a few seconds.
  useEffect(() => {
    if (banner.kind !== 'back') return;
    const t = setTimeout(() => dispatch({ type: 'hide' }), BACK_MS);
    return () => clearTimeout(t);
  }, [banner]);

  // The browser knows when the device itself has no network.
  const offline = useOffline();
  const text = bannerText(banner);
  return (
    <>
      {offline && <p className="banner offline" role="status">This device is offline. The call comes back when the network does.</p>}
      {text && (
        <p className={`banner ${banner.kind}`} role="status" data-kind={banner.kind}>
          {text}
        </p>
      )}
    </>
  );
}
// purpleume:excerpt end

function useOffline(): boolean {
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return offline;
}
