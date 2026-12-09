<script setup lang="ts">
// The candidate's side: device check, the recording notice and consent, then
// the call. Rendered in the browser only: the key of the link is after # and
// never reaches the server with the page request.
const props = defineProps<{ id: string }>();

const key = ref<string | null>(new URLSearchParams(location.hash.slice(1)).get('k'));
const consent = ref(false);
const status = ref('');
const preview = useTemplateRef<HTMLVideoElement>('preview');

// The token route checks the key; the SDK asks again when it reconnects.
const getToken = async () =>
  (await $fetch<{ token: string }>(`/api/interviews/${props.id}/token`, { method: 'POST', body: { key: key.value } })).token;

const room = useInterviewRoom({ getToken, messages: false, onEnd: (note) => (status.value = note) });
const joined = computed(() => room.state.value !== 'idle');

// Device check: the camera and microphone before joining, stopped on joining.
let stream: MediaStream | undefined;
const stopPreview = () => stream?.getTracks().forEach((t) => t.stop());
onMounted(async () => {
  if (!key.value) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    if (preview.value) preview.value.srcObject = stream;
    status.value = 'Camera and microphone work.';
  } catch (err) {
    status.value = `Camera or microphone not available: ${(err as Error).name}`;
  }
});
onBeforeUnmount(stopPreview);

async function join() {
  try {
    if (consent.value) await $fetch(`/api/interviews/${props.id}/consent`, { method: 'POST', body: { key: key.value, consent: true } });
    stopPreview();
    status.value = '';
    await room.join();
  } catch (err) {
    status.value = describeError(err);
  }
}
</script>

<template>
  <p v-if="!key">Open the link exactly as you received it.</p>
  <section v-else-if="joined">
    <p v-if="room.state.value === 'connecting'" role="status">Connecting...</p>
    <p class="controls">
      <button id="leave" @click="room.leave()">Leave</button>
      <button id="mute" @click="room.toggleMicrophone()">{{ room.micMuted.value ? 'Unmute' : 'Mute' }}</button>
      <button v-if="room.playbackBlocked.value" @click="room.resumePlayback()">Play sound</button>
      <span v-if="room.recording.value" id="rec-badge" class="recording">Recording</span>
      <span role="status">{{ room.note.value }}</span>
    </p>
    <div class="tiles">
      <PersonTile v-for="p in room.people.value" :key="p.identity" :person="p" :label="p.isLocal ? '(you)' : ''" />
    </div>
  </section>
  <section v-else>
    <video ref="preview" class="preview" autoplay playsinline muted />
    <p id="status" role="status">{{ status }}</p>
    <p class="notice">
      The interviewers may record this interview only if you agree. While it is recorded, you see <strong>Recording</strong> on your
      screen. Their notes and scores are private to them.
    </p>
    <label class="consent"><input id="consent" v-model="consent" type="checkbox" /> I agree to this interview being recorded</label>
    <p><button id="join" @click="join">Join the interview</button></p>
  </section>
</template>
