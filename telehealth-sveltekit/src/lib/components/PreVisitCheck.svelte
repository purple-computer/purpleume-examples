<script lang="ts">
  // The patient's check before the waiting room: a preview of the camera, and
  // the round trip from this browser to purpleUMe. It runs in onMount, in the
  // browser only.
  import { onMount } from 'svelte';
  import { listRegions, measureRtt } from '@purpleume/rtc';

  import { describeError } from '#lib/describe.ts';

  let video = $state<HTMLVideoElement>();
  let camera = $state('Checking the camera and microphone...');
  let network = $state('Measuring the connection...');

  onMount(() => {
    let preview: MediaStream | undefined;
    let gone = false;
    void (async () => {
      try {
        preview = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (gone) return preview.getTracks().forEach((t) => t.stop());
        if (video) video.srcObject = preview;
        camera = 'Camera and microphone work.';
      } catch {
        camera = 'Allow the camera and microphone for this site, then reload the page.';
      }
      try {
        const region = (await listRegions()).find((r) => r.status === 'available');
        if (!region) {
          network = 'No region answered. Check your connection.';
          return;
        }
        const ms = Math.round((await measureRtt(region.id)).rttMs);
        network = `Connection to ${region.name}: ${ms} ms${ms > 250 ? ' (slow: video may stutter)' : ''}`;
      } catch (err) {
        network = `Could not measure the connection: ${describeError(err)}`;
      }
    })();
    // The preview gives the camera back before the call opens it again.
    return () => {
      gone = true;
      preview?.getTracks().forEach((t) => t.stop());
    };
  });
</script>

<div class="check">
  <video bind:this={video} class="preview" autoplay playsinline muted></video>
  <p id="camera-check">{camera}</p>
  <p id="network-check">{network}</p>
</div>
