<script setup lang="ts">
// Consent and recording state, polled every 3 seconds, and Start recording.
interface Status {
  consentAt: number | null;
  recording: { state: string; files: string[]; error?: string };
  recorderReady: boolean;
}
const props = defineProps<{ id: string }>();

const { data: status, refresh } = useFetch<Status>(`/api/interviews/${props.id}`, { server: false });
const error = ref('');
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => (timer = setInterval(() => void refresh(), 3000)));
onBeforeUnmount(() => clearInterval(timer));

const state = computed(() => status.value?.recording.state ?? 'off');

async function start() {
  try {
    await $fetch(`/api/interviews/${props.id}/record`, { method: 'POST' });
    error.value = '';
    await refresh();
  } catch (err) {
    error.value = describeError(err);
  }
}
</script>

<template>
  <section>
    <h2>Recording</h2>
    <p id="rec-state">
      {{ status?.consentAt ? 'The candidate agreed to be recorded.' : 'The candidate has not agreed to be recorded.' }} State: {{ state
      }}{{ status?.recording.files.length ? ` (${status.recording.files.length} files)` : '' }}
    </p>
    <button v-if="status?.recorderReady" id="record" :disabled="!status?.consentAt || state === 'starting' || state === 'recording'" @click="start">
      Start recording
    </button>
    <p v-else-if="status">Set RECORDER_URL and RECORDER_SECRET to record.</p>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
