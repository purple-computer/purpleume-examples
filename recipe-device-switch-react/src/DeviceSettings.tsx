import { useRef, useState } from 'react';
import { useCamera, useMediaDevices, useMicrophone, useRoomEvent } from '@purpleume/react';

import { canChooseSpeaker, capturedDeviceId, deviceLabel, loadChoices, saveChoices, toSaved } from './preferences';

/**
 * Three menus: camera, microphone and speaker. A new camera or microphone is
 * captured and published in place of the old one; the speaker goes to
 * RoomAudio through `onSpeaker`.
 */
export function DeviceSettings({ speaker, onSpeaker }: { speaker: string | undefined; onSpeaker: (id: string) => void }) {
  const camera = useCamera();
  const microphone = useMicrophone();
  // Kept up to date when a device is plugged in or removed.
  const cameras = useMediaDevices('videoinput').devices;
  const microphones = useMediaDevices('audioinput').devices;
  const speakers = useMediaDevices('audiooutput').devices;
  const [error, setError] = useState<string>();
  // What stopped by itself during the call, until a device is picked again.
  const [lost, setLost] = useState<{ camera?: string; microphone?: string }>({});
  // The mute of a microphone that is gone: without a track, `muted` is false.
  const lastMuted = useRef(false);

  // The device was unplugged, or access to it was revoked. The SDK has
  // unpublished the track and starts no other device: say so, and let the
  // person choose, since another camera may show what they did not mean to.
  useRoomEvent('trackEnded', ({ publication, reason }) => {
    const device = publication.source === 'camera' ? 'camera' : 'microphone';
    if (device === 'microphone') lastMuted.current = publication.muted;
    const what = reason === 'device_lost' ? 'was disconnected' : 'could not be started again';
    setLost((l) => ({ ...l, [device]: `Your ${device} ${what}. Pick a ${device} to turn it back on.` }));
  });

  const remember = (patch: Parameters<typeof saveChoices>[0]) => saveChoices({ ...loadChoices(), ...patch });

  // purpleume:excerpt start
  // start() with options replaces the capture: the old track is unpublished
  // and the new device is published under the same source. Remote tiles get
  // the new track; nobody leaves the call.
  async function switchCamera(deviceId: string) {
    setError(undefined);
    setLost((l) => ({ ...l, camera: undefined }));
    try {
      await camera.start({ deviceId });
      remember({ camera: toSaved(deviceId, cameras) });
    } catch (err) {
      setError(`Camera: ${(err as Error).message}`);
    }
  }

  async function switchMicrophone(deviceId: string) {
    setError(undefined);
    setLost((l) => ({ ...l, microphone: undefined }));
    // Without a track (unplugged, or the last switch failed): the mute it had.
    const wasMuted = microphone.track ? microphone.muted : lastMuted.current;
    lastMuted.current = wasMuted;
    try {
      await microphone.start({ deviceId });
      // The new track starts unmuted: keep the mute the person had.
      if (wasMuted) await microphone.setMuted(true);
      remember({ microphone: toSaved(deviceId, microphones) });
    } catch (err) {
      setError(`Microphone: ${(err as Error).message}`);
    }
  }

  function switchSpeaker(deviceId: string) {
    // RoomAudio calls setSinkId on every remote audio element.
    onSpeaker(deviceId);
    remember({ speaker: toSaved(deviceId, speakers) });
  }
  // purpleume:excerpt end

  const cameraNow = capturedDeviceId(camera.track?.track?.mediaStreamTrack) ?? '';
  const microphoneNow = capturedDeviceId(microphone.track?.track?.mediaStreamTrack) ?? '';
  const speakerSupported = canChooseSpeaker();

  return (
    <fieldset className="settings">
      <legend>Devices</legend>
      <label>
        Camera
        <select value={cameraNow} disabled={camera.pending || cameras.length === 0} onChange={(e) => void switchCamera(e.target.value)}>
          {!cameraNow && <option value="">Camera off</option>}
          {cameras.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {deviceLabel(d, i, 'Camera')}
            </option>
          ))}
        </select>
      </label>
      <label>
        Microphone
        <select value={microphoneNow} disabled={microphone.pending || microphones.length === 0} onChange={(e) => void switchMicrophone(e.target.value)}>
          {!microphoneNow && <option value="">Microphone off</option>}
          {microphones.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {deviceLabel(d, i, 'Microphone')}
            </option>
          ))}
        </select>
      </label>
      <label>
        Speaker
        <select value={speaker ?? 'default'} disabled={!speakerSupported || speakers.length === 0} onChange={(e) => switchSpeaker(e.target.value)}>
          {speakers.length === 0 && <option value="default">System default</option>}
          {speakers.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {deviceLabel(d, i, 'Speaker')}
            </option>
          ))}
        </select>
        {!speakerSupported && <small>This browser plays on the system's speaker.</small>}
      </label>
      {(camera.pending || microphone.pending) && <p role="status">Switching...</p>}
      {lost.camera && !camera.track && <p role="alert">{lost.camera}</p>}
      {lost.microphone && !microphone.track && <p role="alert">{lost.microphone}</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
