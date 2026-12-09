// What the tablet needs from the browser besides the call: a ringtone, a
// screen that stays on, and full screen.

let audio: AudioContext | undefined;

/**
 * Creates the audio context from the setup tap. Browsers start sound only
 * after a tap on the page; the context made then can ring later without one.
 */
export function unlockAudio(): void {
  audio ??= new AudioContext();
  void audio.resume();
}

/** Rings two tones every two seconds until the returned function is called. */
export function ring(): () => void {
  if (!audio) return () => {};
  const ctx = audio;
  const beep = () => {
    for (const [at, hz] of [[0, 880], [0.25, 660]] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = hz;
      gain.gain.value = 0.25;
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + 0.2);
    }
  };
  beep();
  const timer = setInterval(beep, 2000);
  return () => clearInterval(timer);
}

/** Keeps the screen on while the page is visible; the lock is dropped when the tab is hidden, so it is asked again. */
export function keepScreenOn(): () => void {
  let lock: WakeLockSentinel | undefined;
  const ask = () => {
    if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then((l) => (lock = l), () => {});
  };
  ask();
  document.addEventListener('visibilitychange', ask);
  return () => {
    document.removeEventListener('visibilitychange', ask);
    void lock?.release();
  };
}

export function enterFullscreen(): void {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
}

export function leaveFullscreen(): void {
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}

/** Asks for the camera and microphone once at setup, so the permission is granted before the first call. */
export async function askForDevices(): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  for (const t of stream.getTracks()) t.stop();
}
