<script setup lang="ts">
// The patient's check before the waiting room: a preview of the camera, and
// the round trip from this browser to purpleUMe. Browser only.
import { listRegions, measureRtt } from '@purpleume/rtc';

const video = useTemplateRef<HTMLVideoElement>('video');
const camera = ref('Checking the camera and microphone...');
const network = ref('Measuring the connection...');
let preview: MediaStream | undefined;

onMounted(async () => {
  try {
    preview = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    if (video.value) video.value.srcObject = preview;
    camera.value = 'Camera and microphone work.';
  } catch {
    camera.value = 'Allow the camera and microphone for this site, then reload the page.';
  }
  try {
    const region = (await listRegions()).find((r) => r.status === 'available');
    if (!region) {
      network.value = 'No region answered. Check your connection.';
      return;
    }
    const ms = Math.round((await measureRtt(region.id)).rttMs);
    network.value = `Connection to ${region.name}: ${ms} ms${ms > 250 ? ' (slow: video may stutter)' : ''}`;
  } catch (err) {
    network.value = `Could not measure the connection: ${describeError(err)}`;
  }
});

// The preview gives the camera back before the call opens it again.
onBeforeUnmount(() => preview?.getTracks().forEach((t) => t.stop()));
</script>

<template>
  <div class="check">
    <video ref="video" class="preview" autoplay playsinline muted />
    <p id="camera-check">{{ camera }}</p>
    <p id="network-check">{{ network }}</p>
  </div>
</template>
