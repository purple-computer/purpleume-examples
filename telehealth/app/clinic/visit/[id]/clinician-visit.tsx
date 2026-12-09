'use client';

// The clinician in the visit, with End visit, which closes the room for both.
import Link from 'next/link';
import { useState } from 'react';

import { Visit } from '../../../call';
import { fetchJson } from '../../../fetch-json';

export function ClinicianVisit({ id }: { id: string }) {
  const [ended, setEnded] = useState('');
  const [error, setError] = useState('');

  async function end() {
    try {
      await fetchJson(`/api/clinic/visits/${id}/end`, { method: 'POST' });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main className="wide">
      <p className="controls">
        <Link href="/clinic">Back to the clinic</Link>
        {!ended && (
          <button id="end-visit" onClick={end}>
            End visit
          </button>
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      {ended ? (
        <p id="ended" role="status">
          {ended}
        </p>
      ) : (
        <Visit tokenPath={`/api/clinic/visits/${id}/token`} otherLabel="patient" onEnded={setEnded} />
      )}
    </main>
  );
}
