import { useEffect, useState } from 'react';
import { useCamera, useLocalParticipant } from '@purpleume/react';

import { isBad, useLasting } from './quality';

/** How long your own connection must stay poor before the toast shows. */
export const TOAST_AFTER_MS = 10_000;

// Your own link: a toast once it has been poor for a while, with one way to
// lighten the load (stop sending video) and one to dismiss it.
export function PoorLinkToast() {
  const me = useLocalParticipant();
  const camera = useCamera();
  const bad = isBad(me?.connectionQuality);
  const show = useLasting(bad, TOAST_AFTER_MS);
  const [dismissed, setDismissed] = useState(false);
  // Shown again the next time it turns poor.
  useEffect(() => {
    if (!bad) setDismissed(false);
  }, [bad]);

  if (!show || dismissed) return null;
  return (
    <div role="alert" className="toast">
      Your connection is {me?.connectionQuality === 'lost' ? 'lost' : 'poor'}. Others may see a frozen picture.
      {camera.enabled && <button onClick={() => camera.stop().catch(() => {})}>Turn camera off</button>}
      <button onClick={() => setDismissed(true)}>Dismiss</button>
    </div>
  );
}
