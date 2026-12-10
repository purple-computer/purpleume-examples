// The sound alarm of the parents' page. The nursery's audio is measured on
// the parent's phone: the Pi only streams, and nothing is analysed anywhere
// else. levelDb and SoundAlarm are plain functions (test/sound.test.mjs);
// watchLevel connects them to a received audio track in the browser.

/** The loudness of a block of samples (-1..1) in dBFS: 0 is full scale, silence is -Infinity. */
export function levelDb(samples) {
  if (!samples.length) return -Infinity;
  let sum = 0;
  for (const s of samples) sum += s * s;
  const rms = Math.sqrt(sum / samples.length);
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

/**
 * Rings once when the level stays at or above thresholdDb for holdMs, then
 * stays quiet for cooldownMs, so that a crying baby gives one alert and not
 * one every second. A short noise (a door, a cough) shorter than holdMs does
 * not ring.
 */
export class SoundAlarm {
  constructor({ thresholdDb = -35, holdMs = 1500, cooldownMs = 30_000 } = {}) {
    this.thresholdDb = thresholdDb;
    this.holdMs = holdMs;
    this.cooldownMs = cooldownMs;
    this.loudSince = null;
    this.quietUntil = -Infinity;
  }

  /** Feeds one measurement; returns true when the alarm rings. */
  push(db, now) {
    if (db < this.thresholdDb) {
      this.loudSince = null;
      return false;
    }
    this.loudSince ??= now;
    if (now - this.loudSince < this.holdMs || now < this.quietUntil) return false;
    this.quietUntil = now + this.cooldownMs;
    return true;
  }
}

/**
 * Measures a MediaStreamTrack every intervalMs and calls onLevel(db). Create
 * it from a tap or click: browsers start an AudioContext only after one.
 */
export function watchLevel(mediaStreamTrack, onLevel, intervalMs = 200) {
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(new MediaStream([mediaStreamTrack]));
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  source.connect(analyser); // not to ctx.destination: the audio element plays the sound
  const buf = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    onLevel(levelDb(buf));
  }, intervalMs);
  void ctx.resume();
  return {
    stop() {
      clearInterval(timer);
      void ctx.close();
    },
  };
}
