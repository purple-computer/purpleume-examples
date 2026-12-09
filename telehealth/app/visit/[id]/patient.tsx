'use client';

// The patient's page: the pre-visit check, the waiting room, then the visit.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { listRegions, measureRtt } from '@purpleume/rtc/rtt';

import { Visit } from '../../call';
import { fetchJson } from '../../fetch-json';

type Stage = 'check' | 'waiting' | 'visit' | 'ended';

/** How often the waiting room asks, and for how long at most before it stops. */
const POLL_MS = 3000;
const WAIT_LIMIT_MS = 60 * 60 * 1000;

export function Patient({ id }: { id: string }) {
  const [stage, setStage] = useState<Stage>('check');
  const [ended, setEnded] = useState('');

  if (stage === 'check') return <Check id={id} onReady={(status) => setStage(status === 'admitted' ? 'visit' : 'waiting')} onEnded={(t) => (setEnded(t), setStage('ended'))} />;
  if (stage === 'waiting') return <Waiting id={id} onAdmitted={() => setStage('visit')} onEnded={(t) => (setEnded(t), setStage('ended'))} />;
  if (stage === 'visit')
    return (
      <main className="wide">
        <h1>Your visit</h1>
        <Visit tokenPath={`/api/visits/${id}/token`} otherLabel="clinician" onEnded={(t) => (setEnded(t), setStage('ended'))} />
      </main>
    );
  return (
    <main>
      <h1>Visit</h1>
      <p id="ended" role="status">
        {ended}
      </p>
    </main>
  );
}

/** Before the waiting room: the camera, the round trip to purpleUMe, a name. */
function Check({ id, onReady, onEnded }: { id: string; onReady: (status: string) => void; onEnded: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState('Asking for the camera and microphone...');
  const [rtt, setRtt] = useState('Measuring the connection...');
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let stream: MediaStream | undefined;
    let gone = false;
    navigator.mediaDevices
      .getUserMedia({ video: true, audio: true })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) video.current.srcObject = s;
        setCamera('Camera and microphone work.');
      })
      .catch(() => setCamera('Allow the camera and microphone for this site, then reload the page.'));
    // The round trip from this browser to purpleUMe, measured before joining.
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(15_000)]);
    listRegions({ signal })
      .then((regions) => {
        const region = regions.find((r) => r.status === 'available') ?? regions[0];
        if (!region) throw new Error('no region');
        return measureRtt({ pingUrl: region.pingUrl }, { signal });
      })
      .then((r) => setRtt(`Round trip: ${Math.round(r.rttMs)} ms${r.rttMs > 300 ? '. That is slow: move closer to the Wi-Fi router or use a cable if you can.' : '.'}`))
      .catch(() => setRtt('The connection could not be measured. Run the network test at purpleume.com/network-test if the visit does not connect.'));
    return () => {
      gone = true;
      abort.abort();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function ready(e: FormEvent) {
    e.preventDefault();
    try {
      const { status } = await fetchJson<{ status: string }>(`/api/visits/${id}/check-in`, { body: { name } });
      onReady(status);
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 404 || status === 410) onEnded((err as Error).message);
      else setError((err as Error).message);
    }
  }

  return (
    <main>
      <h1>Before your visit</h1>
      <video ref={video} autoPlay muted playsInline className="preview" />
      <p id="camera-check">{camera}</p>
      <p id="rtt">{rtt}</p>
      <form onSubmit={ready}>
        <label>
          Your name
          <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
        </label>
        <button id="ready">I am ready</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

/** The waiting room: asks the server every few seconds until Admit, for an hour at most. */
function Waiting({ id, onAdmitted, onEnded }: { id: string; onAdmitted: () => void; onEnded: (text: string) => void }) {
  const [round, setRound] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [problem, setProblem] = useState('');
  // The parent passes new functions on every render: keep the latest in refs
  // so that the polling below starts once.
  const admitted = useRef(onAdmitted);
  const ended = useRef(onEnded);
  admitted.current = onAdmitted;
  ended.current = onEnded;

  useEffect(() => {
    const until = Date.now() + WAIT_LIMIT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    async function ask() {
      try {
        const { status } = await fetchJson<{ status: string }>(`/api/visits/${id}/status`);
        setProblem('');
        if (status === 'admitted') return admitted.current();
        if (status === 'ended') return ended.current('The visit has ended.');
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 401 || status === 404 || status === 409) return ended.current((err as Error).message);
        setProblem('Connection to the clinic lost. Trying again...');
      }
      if (gone) return;
      if (Date.now() > until) return setStopped(true);
      timer = setTimeout(ask, POLL_MS);
    }
    void ask();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [id, round]);

  return (
    <main>
      <h1>Waiting room</h1>
      {stopped ? (
        <p className="warn">
          You have waited an hour. <button onClick={() => (setStopped(false), setRound((r) => r + 1))}>Keep waiting</button>
        </p>
      ) : (
        <p id="waiting" className="notice" role="status">
          The clinician will let you in shortly. Keep this page open.
        </p>
      )}
      {problem && <p role="status">{problem}</p>}
    </main>
  );
}
