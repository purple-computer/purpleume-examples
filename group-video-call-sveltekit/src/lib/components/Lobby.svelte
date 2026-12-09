<script lang="ts">
  // Name, camera and microphone, with a preview, before joining. The name goes
  // to the page's form action, which sets the attendee cookie; the devices
  // stay in the browser and go to the call.
  import { enhance } from '$app/forms';

  import type { Devices } from '#lib/meeting.svelte.ts';

  let { note, onjoin }: { note: string; onjoin: (devices: Devices) => void } = $props();

  let cameras = $state.raw<MediaDeviceInfo[]>([]);
  let microphones = $state.raw<MediaDeviceInfo[]>([]);
  let cameraId = $state('');
  let microphoneId = $state('');
  let problem = $state('');
  let preview = $state<HTMLVideoElement>();

  // Effects run in the browser only. The preview follows the chosen devices;
  // the stream stops when they change or the lobby goes away.
  $effect(() => {
    const cam = cameraId;
    const mic = microphoneId;
    let stream: MediaStream | undefined;
    let gone = false;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: cam ? { deviceId: { exact: cam } } : true,
          audio: mic ? { deviceId: { exact: mic } } : true,
        });
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        if (preview) preview.srcObject = stream;
        problem = '';
      } catch (err) {
        problem = `Camera or microphone: ${(err as Error).message}. You can still join and turn them on later.`;
      }
      // Labels are filled in once the page has permission.
      const all = await navigator.mediaDevices.enumerateDevices();
      if (gone) return;
      cameras = all.filter((d) => d.kind === 'videoinput');
      microphones = all.filter((d) => d.kind === 'audioinput');
    })();
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  });
</script>

<form
  class="lobby"
  method="POST"
  aria-label="Before you join"
  use:enhance={() =>
    async ({ result, update }) => {
      if (result.type === 'success') onjoin({ cameraId: cameraId || undefined, microphoneId: microphoneId || undefined });
      else if (result.type === 'failure') problem = String(result.data?.error ?? 'Could not join');
      else await update();
    }}
>
  <h2>Join the meeting</h2>
  <video bind:this={preview} autoplay playsinline muted class="mirror"></video>
  <label>Your name <input id="name" name="name" maxlength="40" required autocomplete="nickname" /></label>
  <label>
    Camera
    <select bind:value={cameraId}>
      <option value="">Default</option>
      {#each cameras as d, i (d.deviceId || i)}
        <option value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>
      {/each}
    </select>
  </label>
  <label>
    Microphone
    <select bind:value={microphoneId}>
      <option value="">Default</option>
      {#each microphones as d, i (d.deviceId || i)}
        <option value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>
      {/each}
    </select>
  </label>
  <button id="join">Join</button>
  {#if problem || note}
    <p role="alert">{problem || note}</p>
  {/if}
</form>
