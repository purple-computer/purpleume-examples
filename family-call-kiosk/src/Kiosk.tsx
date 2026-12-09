import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { kioskApi, type KioskSettings } from './api';
import { askForDevices, enterFullscreen, keepScreenOn, leaveFullscreen, ring, unlockAudio } from './device';
import { describe } from './describe';
import { KioskCall } from './KioskCall';
import { afterPoll, AUTO_ANSWER_SECONDS, autoAnswerLeft, initial, loadSettings, POLL_MS, saveSettings, type Screen } from './kiosk-rules';

/** The tablet: setup once, then a clock, a ringing screen with one big button, and the call. */
export function Kiosk() {
  const [settings, setSettings] = useState<KioskSettings | null>(() => loadSettings(localStorage));
  // The setup tap unlocks sound and the camera; after a reload the tablet asks for one tap again.
  const [started, setStarted] = useState(false);
  const [screen, setScreen] = useState<Screen>({ kind: settings ? 'idle' : 'setup' });
  const [now, setNow] = useState(() => Date.now());
  const [note, setNote] = useState('');
  const [online, setOnline] = useState(true);
  const [firstToken, setFirstToken] = useState<string>();
  const api = useMemo(() => (settings ? kioskApi(settings.secret) : null), [settings]);
  const screenRef = useRef(screen);
  screenRef.current = screen;

  // Ask the server every few seconds. During a call the poll keeps the call alive.
  useEffect(() => {
    if (!api || !started) return;
    let stop = false;
    const tick = async () => {
      const s = screenRef.current;
      try {
        const { ring: r } = await api.poll(s.kind === 'call' ? s.callId : undefined);
        if (!stop) setScreen((cur) => afterPoll(cur, r, Date.now()));
        setOnline(true);
      } catch (err) {
        setOnline(false);
        if ((err as { status?: number }).status === 401) setNote('The kiosk secret was refused. Set the kiosk up again.');
      }
    };
    void tick();
    const timer = setInterval(tick, POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [api, started]);

  // The clock, and the auto-answer countdown.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // The ringtone plays while the screen is ringing.
  const ringing = screen.kind === 'ringing' ? screen.ring.callId : null;
  useEffect(() => (ringing ? ring() : undefined), [ringing]);

  // purpleume:excerpt start
  // One tap: this click is the gesture that lets the browser play the
  // caller's sound, so the call starts with audio and in full screen.
  const answer = useCallback(async () => {
    const s = screenRef.current;
    if (s.kind !== 'ringing' || !api || !settings) return;
    enterFullscreen();
    try {
      const { token, callerName } = await api.answer(s.ring.callId, settings.name);
      setFirstToken(token);
      setScreen({ kind: 'call', callId: s.ring.callId, callerName });
    } catch (err) {
      setNote(describe(err as Error));
      setScreen({ kind: 'idle' });
    }
  }, [api, settings]);

  // RoomProvider's getToken: the answer's token first; when the SDK reconnects
  // after the Wi-Fi drops, a fresh one for the same call, with nobody tapping.
  const callId = screen.kind === 'call' ? screen.callId : null;
  const getToken = useMemo(() => {
    let first = firstToken;
    return async () => {
      const token = first ?? (await api!.answer(callId!, settings!.name)).token;
      first = undefined;
      return token;
    };
  }, [firstToken, callId, api, settings]);
  // purpleume:excerpt end

  const end = useCallback(
    (why?: string) => {
      const s = screenRef.current;
      if (s.kind === 'call') void api?.end(s.callId).catch(() => {});
      leaveFullscreen();
      setFirstToken(undefined);
      setScreen({ kind: 'idle' });
      if (why) setNote(why);
    },
    [api],
  );

  // Auto-answer: chosen at setup for a relative who cannot tap.
  const left = screen.kind === 'ringing' && settings ? autoAnswerLeft(settings, screen.since, now) : null;
  useEffect(() => {
    if (left === 0) void answer();
  }, [left, answer]);

  async function start() {
    unlockAudio();
    keepScreenOn();
    setStarted(true);
    try {
      await askForDevices();
    } catch (err) {
      setNote(`Allow the camera and microphone for this site: ${(err as Error).message}`);
    }
  }

  function onSetup(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const s = { secret: String(form.get('secret')), name: String(form.get('name')).trim() || 'Home', autoAnswer: form.get('auto') === 'on' };
    saveSettings(localStorage, s);
    setSettings(s);
    setScreen({ kind: 'idle' });
    void start();
  }

  if (screen.kind === 'setup' || !settings) {
    return (
      <main className="setup">
        <h1>Set up this kiosk</h1>
        <form onSubmit={onSetup}>
          <label>
            Kiosk secret <input id="secret" name="secret" type="password" required minLength={24} autoComplete="off" />
          </label>
          <label>
            Name shown to callers <input id="kiosk-name" name="name" required maxLength={40} placeholder="Grandma" />
          </label>
          <label className="check">
            <input id="auto" name="auto" type="checkbox" /> Answer by itself after {AUTO_ANSWER_SECONDS} seconds
          </label>
          <button id="setup">Start the kiosk</button>
        </form>
      </main>
    );
  }

  if (!started) {
    return (
      <main className="idle">
        <button id="start" className="big" onClick={() => void start()}>
          Tap to start
        </button>
      </main>
    );
  }

  if (screen.kind === 'call' && firstToken !== undefined) {
    return (
      <RoomProvider
        getToken={getToken}
        onError={(err) => end(describe(err))}
        onDisconnected={(reason) => end(reason === 'client_initiated' ? undefined : `The call ended: ${reason}`)}
      >
        <KioskCall callerName={screen.callerName} onEnd={() => end()} />
        <RoomAudio />
      </RoomProvider>
    );
  }

  if (screen.kind === 'ringing') {
    const { callId: ringId, callerName } = screen.ring;
    return (
      <main className="ringing" id="ringing">
        <div className="avatar">{initial(callerName)}</div>
        <h1>{callerName} is calling</h1>
        <button id="answer" className="big answer" onClick={() => void answer()}>
          Answer
        </button>
        {left !== null && <p className="countdown">Answering by itself in {left} s</p>}
        <button id="decline" className="decline" onClick={() => void api?.decline(ringId).finally(() => setScreen({ kind: 'idle' }))}>
          Not now
        </button>
      </main>
    );
  }

  const time = new Date(now);
  return (
    <main className="idle" id="idle">
      <p className="clock">{time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
      <p className="date">{time.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</p>
      <p className="status" id="kiosk-status">
        {online ? `${settings.name}: waiting for calls` : 'Not connected to the server. Check the Wi-Fi.'}
      </p>
      {note && <p className="note">{note}</p>}
    </main>
  );
}
