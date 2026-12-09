import { useEffect } from 'react';
import { useScreenShare, useTracks } from '@purpleume/react';
import { PurpleumeError } from '@purpleume/rtc';

import { describe } from './describe';
import { shouldYield } from './presenter';

// purpleume:excerpt start
export function ShareButton({ identity }: { identity: string }) {
  // enabled turns false by itself when the browser's own "Stop sharing" bar
  // ends the capture: the SDK unpublishes the track.
  const share = useScreenShare();
  const screens = useTracks({ sources: ['screen'] });
  const other = screens.find((s) => !s.participant.isLocal);

  // One presenter at a time. If two shares started together, one gives way.
  const yieldNow = shouldYield(screens, identity);
  useEffect(() => {
    if (yieldNow) share.stop().catch(() => {});
  }, [yieldNow, share]);

  if (other && !share.enabled) {
    return (
      <button disabled title="One person shares at a time">
        {other.participant.name ?? other.participant.identity} is presenting
      </button>
    );
  }
  const cancelled = share.error instanceof PurpleumeError && share.error.code === 'device_permission_denied';
  return (
    <>
      {/* start() and toggle() must run in the click: the browser opens its picker only then. */}
      <button disabled={share.pending} onClick={() => share.toggle().catch(() => {})}>
        {share.enabled ? 'Stop sharing' : 'Share screen'}
      </button>
      {share.error && <span role="alert">{cancelled ? 'Sharing was cancelled' : describe(share.error)}</span>}
    </>
  );
}
// purpleume:excerpt end
