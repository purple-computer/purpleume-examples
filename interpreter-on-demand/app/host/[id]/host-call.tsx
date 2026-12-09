'use client';

import { useEffect, useState } from 'react';

import { Call } from '../../call';

export function HostCall({ id }: { id: string }) {
  const [link, setLink] = useState('');
  const [ended, setEnded] = useState('');
  useEffect(() => setLink(sessionStorage.getItem(`guest-link-${id}`) ?? ''), [id]);
  if (ended) return <p role="status">{ended}</p>;
  return (
    <>
      {link && (
        <p>
          Send this link to the other person: <span className="link" id="guest-link">{link}</span>
        </p>
      )}
      <Call access={{ id }} name="Host" onEnded={setEnded} />
    </>
  );
}
