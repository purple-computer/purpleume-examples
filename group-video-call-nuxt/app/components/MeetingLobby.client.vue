<script setup lang="ts">
// Name, camera and microphone, with a preview, before joining. Browser only:
// it opens the camera with getUserMedia.
import type { Devices } from '~/composables/useMeeting';

const props = defineProps<{ id: string; note: string }>();
const emit = defineEmits<{ join: [devices: Devices] }>();

const name = useState('display-name', () => '');
const cameras = shallowRef<MediaDeviceInfo[]>([]);
const microphones = shallowRef<MediaDeviceInfo[]>([]);
const cameraId = ref('');
const microphoneId = ref('');
const problem = ref('');
const preview = useTemplateRef<HTMLVideoElement>('preview');

// The preview follows the chosen devices; the stream stops when they change
// or the lobby goes away.
watch(
  [cameraId, microphoneId],
  async ([cam, mic], _old, onCleanup) => {
    let stream: MediaStream | undefined;
    let gone = false;
    onCleanup(() => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    });
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: cam ? { deviceId: { exact: cam } } : true,
        audio: mic ? { deviceId: { exact: mic } } : true,
      });
      if (gone) return stream.getTracks().forEach((t) => t.stop());
      if (preview.value) preview.value.srcObject = stream;
      problem.value = '';
    } catch (err) {
      problem.value = `Camera or microphone: ${(err as Error).message}. You can still join and turn them on later.`;
    }
    // Labels are filled in once the page has permission.
    const all = await navigator.mediaDevices.enumerateDevices();
    if (gone) return;
    cameras.value = all.filter((d) => d.kind === 'videoinput');
    microphones.value = all.filter((d) => d.kind === 'audioinput');
  },
  { immediate: true },
);

async function join() {
  try {
    await $fetch(`/api/meetings/${props.id}/join`, { method: 'POST', body: { name: name.value } });
    emit('join', { cameraId: cameraId.value || undefined, microphoneId: microphoneId.value || undefined });
  } catch (err) {
    problem.value = describeError(err);
  }
}
</script>

<template>
  <form class="lobby" aria-label="Before you join" @submit.prevent="join">
    <h2>Join the meeting</h2>
    <video ref="preview" autoplay playsinline muted class="mirror" />
    <label>Your name <input id="name" v-model="name" maxlength="40" required /></label>
    <label>
      Camera
      <select v-model="cameraId">
        <option value="">Default</option>
        <option v-for="(d, i) in cameras" :key="d.deviceId || i" :value="d.deviceId">{{ d.label || `Camera ${i + 1}` }}</option>
      </select>
    </label>
    <label>
      Microphone
      <select v-model="microphoneId">
        <option value="">Default</option>
        <option v-for="(d, i) in microphones" :key="d.deviceId || i" :value="d.deviceId">{{ d.label || `Microphone ${i + 1}` }}</option>
      </select>
    </label>
    <button id="join">Join</button>
    <p v-if="problem || note" role="alert">{{ problem || note }}</p>
  </form>
</template>
